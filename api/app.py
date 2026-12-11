"""
Feladatkezelő REST API (Flask + PostgreSQL)

Állapotmentes szolgáltatás: semmilyen adatot nem tárol a konténerben,
minden a PostgreSQL adatbázisba kerül. Ezért futhat belőle több replika.

Végpontok:
  GET    /api/health          - healthcheck (a Swarm ezt hívja)
  GET    /api/info            - melyik replika (konténer) válaszolt, DB-állapot, verzió
  GET    /api/tasks           - feladatok listázása
  POST   /api/tasks           - új feladat
         {"title": "...", "description": "...", "status": "todo|doing|done",
          "priority": "low|normal|high", "due_date": "ÉÉÉÉ-HH-NN" vagy null}
  PATCH  /api/tasks/<id>      - módosítás (a fenti mezők bármelyike);
                                üres törzzsel: kész <-> teendő átváltás
  DELETE /api/tasks/<id>      - feladat törlése
"""

import os
import socket
import time
from datetime import date

import psycopg
from psycopg.rows import dict_row
from flask import Flask, jsonify, request

app = Flask(__name__)
app.json.ensure_ascii = False  # ékezetes karakterek olvashatóan a JSON-ben

HOSTNAME = socket.gethostname()  # Swarmban a konténer ID-ja -> látszik, melyik replika válaszolt

STATUSES = ("todo", "doing", "done")
PRIORITIES = ("low", "normal", "high")


def read_password() -> str:
    """A jelszót Docker secretből olvassuk (/run/secrets/db_password), nem környezeti változóból."""
    path = os.environ.get("DB_PASSWORD_FILE")
    if path and os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            return f.read().strip()
    return os.environ.get("DB_PASSWORD", "")


DB_CONFIG = {
    "host": os.environ.get("DB_HOST", "db"),  # a "db" a Swarm service neve -> DNS alapú elérés
    "port": int(os.environ.get("DB_PORT", "5432")),
    "dbname": os.environ.get("DB_NAME", "feladatok"),
    "user": os.environ.get("DB_USER", "feladat"),
    "connect_timeout": 3,
}

# A séma idempotens: új telepítésnél létrehozza a táblát, a korábbi (1.0/1.1) adatbázist
# pedig adatvesztés nélkül kiegészíti az új oszlopokkal.
SCHEMA = """
CREATE TABLE IF NOT EXISTS tasks (
    id          SERIAL PRIMARY KEY,
    title       VARCHAR(200) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    done        BOOLEAN NOT NULL DEFAULT FALSE,
    created_by  VARCHAR(64) NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS status   VARCHAR(8) NOT NULL DEFAULT 'todo';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS priority VARCHAR(8) NOT NULL DEFAULT 'normal';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS due_date DATE;
UPDATE tasks SET status = 'done' WHERE done AND status <> 'done';
"""

_schema_ready = False


def get_conn():
    return psycopg.connect(password=read_password(), row_factory=dict_row, **DB_CONFIG)


def ensure_schema():
    """A táblát az első kéréskor hozzuk létre. Ha az adatbázis még indul, újrapróbáljuk."""
    global _schema_ready
    if _schema_ready:
        return
    last_error = None
    for _ in range(10):
        try:
            with get_conn() as conn:
                # advisory lock: több API-replika egyszerre indulásakor se ütközzön a séma-módosítás
                conn.execute("SELECT pg_advisory_xact_lock(42)")
                conn.execute(SCHEMA)
            _schema_ready = True
            return
        except psycopg.Error as exc:
            last_error = exc
            time.sleep(1)
    raise last_error


def serialize(row):
    row["created_at"] = row["created_at"].isoformat()
    row["due_date"] = row["due_date"].isoformat() if row.get("due_date") else None
    return row


class ValidationError(Exception):
    pass


def clean_fields(data, partial):
    """Bejövő mezők ellenőrzése. partial=True: csak a megadott mezőket nézzük (PATCH)."""
    out = {}
    if "title" in data or not partial:
        title = str(data.get("title", "")).strip()
        if not title:
            raise ValidationError("A cím megadása kötelező")
        if len(title) > 200:
            raise ValidationError("A cím legfeljebb 200 karakter lehet")
        out["title"] = title
    if "description" in data:
        out["description"] = str(data.get("description") or "").strip()[:5000]
    if "status" in data:
        if data["status"] not in STATUSES:
            raise ValidationError("Érvénytelen állapot")
        out["status"] = data["status"]
    if "priority" in data:
        if data["priority"] not in PRIORITIES:
            raise ValidationError("Érvénytelen prioritás")
        out["priority"] = data["priority"]
    if "due_date" in data:
        raw = data["due_date"]
        if raw in (None, ""):
            out["due_date"] = None
        else:
            try:
                out["due_date"] = date.fromisoformat(str(raw))
            except ValueError:
                raise ValidationError("A határidő formátuma: ÉÉÉÉ-HH-NN")
    if "status" in out:
        out["done"] = out["status"] == "done"   # a régi mező szinkronban marad
    return out


@app.after_request
def add_served_by(response):
    response.headers["X-Served-By"] = HOSTNAME
    return response


@app.errorhandler(ValidationError)
def validation_error(exc):
    return jsonify(error=str(exc)), 400


@app.errorhandler(psycopg.Error)
def db_error(exc):
    app.logger.error("Adatbázis hiba: %s", exc)
    return jsonify(error="Az adatbázis nem érhető el"), 503


@app.get("/api/health")
def health():
    # Egyszerű liveness-ellenőrzés: a folyamat él és válaszol.
    # (Szándékosan nem függ az adatbázistól, hogy DB-kiesésnél ne indítsa újra feleslegesen az API-t.)
    return jsonify(status="ok", host=HOSTNAME)


@app.get("/api/info")
def info():
    db_ok = True
    try:
        with get_conn() as conn:
            conn.execute("SELECT 1")
    except psycopg.Error:
        db_ok = False
    return jsonify(api_host=HOSTNAME, db_ok=db_ok, version=os.environ.get("APP_VERSION", "dev"))


@app.get("/api/tasks")
def list_tasks():
    ensure_schema()
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM tasks ORDER BY (status = 'done'), due_date NULLS LAST, created_at DESC"
        ).fetchall()
    return jsonify([serialize(r) for r in rows])


@app.post("/api/tasks")
def create_task():
    ensure_schema()
    fields = clean_fields(request.get_json(silent=True) or {}, partial=False)
    fields.setdefault("description", "")
    fields["created_by"] = HOSTNAME
    cols = ", ".join(fields)
    marks = ", ".join(["%s"] * len(fields))
    with get_conn() as conn:
        row = conn.execute(
            f"INSERT INTO tasks ({cols}) VALUES ({marks}) RETURNING *", tuple(fields.values())
        ).fetchone()
    return jsonify(serialize(row)), 201


@app.patch("/api/tasks/<int:task_id>")
def update_task(task_id):
    ensure_schema()
    data = request.get_json(silent=True) or {}
    with get_conn() as conn:
        if not data:
            # visszafelé kompatibilis: üres törzs -> kész <-> teendő átváltás
            row = conn.execute(
                """UPDATE tasks
                   SET status = CASE WHEN status = 'done' THEN 'todo' ELSE 'done' END,
                       done   = (status <> 'done')
                   WHERE id = %s RETURNING *""",
                (task_id,),
            ).fetchone()
        else:
            fields = clean_fields(data, partial=True)
            if not fields:
                raise ValidationError("Nincs módosítandó mező")
            # az oszlopnevek a clean_fields fix listájából jönnek, nem a felhasználótól
            sets = ", ".join(f"{k} = %s" for k in fields)
            row = conn.execute(
                f"UPDATE tasks SET {sets} WHERE id = %s RETURNING *",
                (*fields.values(), task_id),
            ).fetchone()
    if row is None:
        return jsonify(error="Nincs ilyen feladat"), 404
    return jsonify(serialize(row))


@app.delete("/api/tasks/<int:task_id>")
def delete_task(task_id):
    ensure_schema()
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM tasks WHERE id = %s", (task_id,))
    if cur.rowcount == 0:
        return jsonify(error="Nincs ilyen feladat"), 404
    return "", 204


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
