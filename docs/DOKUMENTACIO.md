# Docker Swarm projektfeladat – Dokumentáció

**Tárgy:** Felhőszámítás / Cloud Computing
**Hallgató:** <Név, Neptun-kód>
**Repository:** <https://github.com/...>
**Nyilvános URL:** <https://....trycloudflare.com>
**Dátum:** <ÉÉÉÉ.HH.NN.>

> A `<...>` és a `[KÉPERNYŐKÉP: ...]` jelölésű helyeket a saját futtatásod eredményeivel töltsd ki, utána exportáld PDF-be.

## 1. Az alkalmazás

Háromrétegű **feladatkezelő** webalkalmazás. A felhasználó a böngészőben feladatokat rögzíthet, listázhat, késznek jelölhet és törölhet. Az adatok PostgreSQL adatbázisban tárolódnak.

[KÉPERNYŐKÉP: a webes felület néhány rögzített feladattal]

## 2. Architektúra

![Architektúra](architektura.png)

| Service | Image | Szerep | Replika |
|---|---|---|---|
| web | saját: `<user>/feladatkezelo-web:1.2.0` (nginx 1.27.2) | UI + reverse proxy, egyetlen publikált port (8080) | 2 |
| api | saját: `<user>/feladatkezelo-api:1.2.0` (Python 3.12, Flask, gunicorn) | REST API, üzleti logika, állapotmentes | 2 → 3 |
| db | `postgres:16.4-alpine` | tartós adattárolás, `db_data` volume | 1 |

**Kommunikáció:** böngésző → (Cloudflare tunnel) → `localhost:8080` → Swarm ingress → `web` → `http://api:5000` → `db:5432`. A service-ek a Swarm DNS-én keresztül, név alapján érik el egymást.

**Hálózatok:** `frontend` overlay (web ↔ api), `backend` overlay `internal: true` beállítással (api ↔ db). Az adatbázis így kívülről és a web konténerből sem érhető el.

**Biztonság:** az adatbázis-jelszó Docker secretben van (`db_password`), a repóban nincs jelszó. Csak a web port van publikálva, az API nem rootként fut, és nginx biztonsági fejléceket állít be.

**Megbízhatóság:** healthcheck mindhárom service-en, `restart_policy: any`, rolling update (`start-first`) automatikus rollbackkel, CPU- és memóriakorlátok.

## 3. Telepítés lépései

```
docker login
export REGISTRY_USER=<user>
./scripts/01-swarm-init.sh     # docker swarm init + docker secret create db_password
./scripts/02-build-push.sh     # docker build + docker push (2 saját image)
./scripts/03-deploy.sh         # docker stack deploy -c stack.yml feladat
./scripts/05-tunnel.sh         # cloudflared tunnel --url http://localhost:8080
```

[KIMENET: `docker node ls`]

[KIMENET: `docker stack services feladat` – minden replika fut]

[KIMENET: `docker stack ps feladat`]

[KÉPERNYŐKÉP: Docker Hub – a két feltöltött saját image]

## 4. Tesztek és eredmények

### 4.1 Funkcionális teszt
Feladat rögzítése a webes felületen, majd visszaolvasása (oldalfrissítés után is megjelenik).

[KÉPERNYŐKÉP: új feladat a listában] · [KIMENET: `docs/teszt-kimenetek/functional.txt`]

**Eredmény:** <sikeres / megjegyzés>

### 4.2 Skálázás
`docker service scale feladat_api=3`: az API replikaszáma 2-ről 3-ra nőtt. A felület bekapcsolható „Kiszolgáló infó” paneljén frissítésenként különböző API-konténer-azonosító látszik (a funkcionális teszt kimenetében is).

[KIMENET: `docs/teszt-kimenetek/scale.txt`]

**Eredmény:** <`feladat_api 3/3`>

### 4.3 Hibatűrés
Az egyik API task konténerét `docker kill` paranccsal leállítottam. A Swarm érzékelte, hogy a tényleges állapot eltér a kívánttól, és új taskot indított. Az alkalmazás közben elérhető maradt, mert a többi replika kiszolgálta a kéréseket.

[KIMENET: `docs/teszt-kimenetek/failover.txt` – a `docker service ps` kimenetében a `Failed` és az új `Running` sor]

**Eredmény:** <sikeres>. Megjegyzés: egy node esetén ez task-szintű helyreállást igazol, node-szintű hibatűrést nem.

### 4.4 Perzisztencia
Az adatbázis-konténert `docker rm -f` paranccsal töröltem. A Swarm új konténert indított ugyanazon a node-on, ugyanazzal a `db_data` volume-mal, és a korábban rögzített feladatok megmaradtak.

[KIMENET: `docs/teszt-kimenetek/persistence.txt`]

**Eredmény:** <sikeres>

### 4.5 Külső elérés
A `https://....trycloudflare.com` címet mobilinternetről (Wi-Fi kikapcsolva) nyitottam meg, és ott is rögzítettem egy feladatot.

[KÉPERNYŐKÉP: telefonos böngésző a trycloudflare URL-lel]

**Eredmény:** <sikeres>

## 5. Ismert korlátozások

- Egy node-os Swarm, ezért node-szintű hibatűrés nincs. A DB a manager node-hoz kötött.
- Az adatbázis egy példányban fut.
- A TryCloudflare URL ideiglenes, és csak a gép és a tunnel futása alatt él.
- Nincs authentikáció, csak tesztadatok kerülnek az alkalmazásba.
