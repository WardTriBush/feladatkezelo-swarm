# Feladatkezelő – Docker Swarm projekt

Felhőszámítás (Cloud Computing) gyakorlati projektfeladat: háromrétegű webalkalmazás telepítése **Docker Swarm** környezetben, nyilvános internetes eléréssel.

**Nyilvános URL:** a Cloudflare Quick Tunnel linkje ideiglenes, és minden indításkor új. Az aktuális cím a beadásban, illetve a bemutatón szerepel (lásd: [6. Nyilvános elérés](#6-nyilvános-elérés-cloudflare-quick-tunnel)).

**Docker Hub:** [`nerik16/feladatkezelo-web`](https://hub.docker.com/r/nerik16/feladatkezelo-web) · [`nerik16/feladatkezelo-api`](https://hub.docker.com/r/nerik16/feladatkezelo-api)

![A felület](docs/kepernyokep.png)

---

## 1. Az alkalmazás célja

**Feladatkezelő** webalkalmazás. A felhasználó feladatot vehet fel címmel, leírással, prioritással (alacsony, közepes, magas) és határidővel. A feladatok állapota teendő, folyamatban vagy kész lehet. A lista kereshető, állapot és prioritás szerint szűrhető, rendezhető. Az összesítő mutatja a készültséget és a lejárt feladatokat. A feladatok szerkeszthetők és törölhetők. Az adatok PostgreSQL adatbázisban tárolódnak tartósan.

Az oldalsáv **„Kiszolgáló infó”** kapcsolójával bekapcsolható egy panel, amely mutatja, melyik web- és API-replika szolgálta ki a kérést. Így a Swarm terheléselosztása szemmel is követhető. Alapból rejtve van. (Ugyanezt jelzi az API-válaszok `X-Served-By` fejléce is.)

## 2. Architektúra

![Architektúra](docs/architektura.png)

```mermaid
flowchart LR
    U[Felhasználó / böngésző] -->|HTTPS| CF[Cloudflare Quick Tunnel]
    CF -->|localhost:8080| ING((Swarm ingress))
    subgraph SWARM[Docker Swarm – stack: feladat]
      subgraph FE[overlay: frontend]
        ING --> WEB[web<br/>nginx · 2 replika]
        WEB -->|http://api:5000| API[api<br/>Flask · 2 replika, skálázható]
      end
      subgraph BE[overlay: backend – internal]
        API -->|db:5432| DB[(db<br/>PostgreSQL · 1 replika)]
      end
      DB --- VOL[(volume: db_data)]
    end
```

| Service | Image | Szerep | Replika | Hálózat | Publikált port |
|---|---|---|---|---|---|
| `web` | `<user>/feladatkezelo-web:1.2.0` (**saját**, `web/Dockerfile`) | Statikus UI + reverse proxy az API felé, egyetlen HTTP belépési pont | 2 | frontend | **8080 → 80** |
| `api` | `<user>/feladatkezelo-api:1.2.0` (**saját**, `api/Dockerfile`) | REST API, üzleti logika (állapotmentes) | 2 (skálázható) | frontend + backend | – |
| `db` | `postgres:16.4-alpine` | Tartós adattárolás | 1 | backend (internal) | – |

### Főbb tervezési döntések

- **Név alapú kommunikáció:** a web az `api`, az API a `db` service nevet használja; a Swarm beépített DNS-e és virtuális IP-je (VIP) osztja el a kéréseket a replikák között.
- **Csak a web publikált.** Az API-nak és az adatbázisnak nincs `ports` beállítása, így kívülről nem érhetők el.
- **Két overlay hálózat:** a `backend` `internal: true`, így az adatbázisnak nincs kifelé vezető kapcsolata, és a web konténer sem éri el közvetlenül.
- **Titokkezelés:** az adatbázis-jelszó **Docker secret** (`db_password`), a konténerekben a `/run/secrets/db_password` fájlban jelenik meg. Se a repóban, se a YAML-ben nincs jelszó.
- **Rögzített image-verziók:** `python:3.12.7-slim`, `nginx:1.27.2-alpine`, `postgres:16.4-alpine`, saját image-ek `1.2.0` taggel (nem `latest`).
- **Healthcheck** mindhárom service-en, **`restart_policy: any`**, **rolling update** (`start-first`, hiba esetén automatikus `rollback`), erőforráskorlátok.
- **Perzisztencia:** a `db_data` named volume a `/var/lib/postgresql/data` könyvtárra csatolódik; a `db` `node.role == manager` megkötéssel mindig ugyanazon a node-on fut, ahol a volume van.
- Az API konténer **nem rootként** fut (`appuser`).

## 3. Könyvtárszerkezet

```
.
├── api/                  # Backend: Flask REST API + Dockerfile
│   ├── app.py
│   ├── requirements.txt
│   └── Dockerfile
├── web/                  # Frontend: nginx + statikus HTML/JS/CSS + Dockerfile
│   ├── nginx.conf
│   ├── html/             # index.html, app.js, style.css, fonts/ (helyben tárolt betűtípusok)
│   └── Dockerfile
├── stack.yml             # Swarm stackfájl (3 service, 2 overlay háló, volume, secret)
├── scripts/
│   ├── 01-swarm-init.sh  # swarm init + db_password secret
│   ├── 02-build-push.sh  # image build + push a registrybe
│   ├── 03-deploy.sh      # docker stack deploy
│   ├── 04-tests.sh       # kötelező tesztek, kimenetek mentése
│   ├── 05-tunnel.sh      # Cloudflare Quick Tunnel
│   └── 99-teardown.sh    # stack eltávolítása
└── docs/
    ├── architektura.svg / .png
    ├── kepernyokep.png   # a felület
    ├── DOKUMENTACIO.md   # a PDF-dokumentáció forrása
    └── teszt-kimenetek/  # a 04-tests.sh valódi kimenetei (1.2.0)
```

## 4. Előfeltételek

- **Docker** 24+ (Linuxon Docker Engine, Windowson/macOS-en Docker Desktop)
- **Docker Hub** fiók (ingyenes), ide kerülnek a saját image-ek
- **cloudflared** a nyilvános eléréshez
  - Windows: `winget install --id Cloudflare.cloudflared`
  - macOS: `brew install cloudflared`
- Bash a szkriptekhez: Linux/macOS terminál, Windowson **Git Bash** vagy **WSL**

## 5. Build és telepítés

```bash
# 0) Docker Hub bejelentkezés és a felhasználónév beállítása
docker login
export REGISTRY_USER=<docker-hub-felhasználónév>

# 1) Swarm létrehozása + db_password secret (véletlen jelszóval)
./scripts/01-swarm-init.sh
#    Ha több hálózati interfész miatt hibát ad:
#    ADVERTISE_ADDR=<gép IP-címe> ./scripts/01-swarm-init.sh

# 2) Saját image-ek buildelése és feltöltése (a stack deploy nem buildel!)
./scripts/02-build-push.sh

# 3) Stack telepítése
./scripts/03-deploy.sh
```

A szkriptek nélkül, kézzel ugyanez:

```bash
docker swarm init
openssl rand -hex 16 | docker secret create db_password -

docker build --provenance=false -t $REGISTRY_USER/feladatkezelo-api:1.2.0 ./api
docker build --provenance=false -t $REGISTRY_USER/feladatkezelo-web:1.2.0 ./web
docker push $REGISTRY_USER/feladatkezelo-api:1.2.0
docker push $REGISTRY_USER/feladatkezelo-web:1.2.0

docker stack deploy -c stack.yml --with-registry-auth feladat
docker stack services feladat
docker stack ps feladat
```

Ezután az alkalmazás elérhető: **http://localhost:8080**

> A Docker Hub repók alapból nyilvánosak. Ha privátra állítod őket, a `--with-registry-auth` kapcsoló adja át a hitelesítést a node-oknak.

## 6. Nyilvános elérés (Cloudflare Quick Tunnel)

```bash
./scripts/05-tunnel.sh
# vagy: cloudflared tunnel --url http://localhost:8080
```

A kimenetben megjelenő `https://<véletlen-név>.trycloudflare.com` címet add meg a beadásban. A tunnel nem futtatja a konténereket a felhőben, csak átjárót ad a saját gépen futó Swarm-alkalmazáshoz: a gépnek és a tunnelnek futnia kell a bemutató alatt. Minden indításkor új URL jön létre. A bemutató után **Ctrl+C**-vel állítsd le.

## 7. Tesztelés

```bash
./scripts/04-tests.sh              # mind a négy teszt
./scripts/04-tests.sh scale        # csak egy: functional | scale | failover | persistence
```

A kimenetek a `docs/teszt-kimenetek/*.txt` fájlokba is mentődnek, ezeket lehet a dokumentációba tenni.

| Teszt | Mit csinál | Elvárt eredmény |
|---|---|---|
| Funkcionális | `POST /api/tasks`, majd `GET /api/tasks` | a rögzített feladat visszaolvasható; a böngészőben is megjelenik |
| Skálázás | `docker service scale feladat_api=3` | `feladat_api` replikái: `3/3` |
| Hibatűrés | `docker kill <egy api konténer>` | a `docker service ps` mutatja a `Failed` taskot és az új `Running` taskot; az app közben is elérhető |
| Perzisztencia | `docker rm -f <db konténer>` | a Swarm új DB konténert indít ugyanazzal a volume-mal, az adatok megmaradnak |
| Külső elérés | a trycloudflare URL megnyitása mobilinternetről | a felület betölt, új feladat rögzíthető |

Hasznos parancsok:

```bash
docker service logs -f feladat_api                 # API naplók
docker service ps feladat_api                      # taskok és állapotuk
docker service update --image $REGISTRY_USER/feladatkezelo-api:1.0.1 feladat_api   # rolling update
docker service rollback feladat_api                # visszaállás
```

## 8. API végpontok

| Metódus | Útvonal | Leírás |
|---|---|---|
| GET | `/api/health` | healthcheck |
| GET | `/api/info` | kiszolgáló replika, DB-állapot, verzió |
| GET | `/api/tasks` | feladatok listája |
| POST | `/api/tasks` | új feladat: `{"title": "...", "description": "...", "priority": "low\|normal\|high", "status": "todo\|doing\|done", "due_date": "ÉÉÉÉ-HH-NN"}` (csak a `title` kötelező) |
| PATCH | `/api/tasks/{id}` | a fenti mezők bármelyikének módosítása; üres törzzsel kész ↔ teendő váltás |
| DELETE | `/api/tasks/{id}` | törlés |

## 9. Ismert korlátozások

- **Egy node-os Swarm:** a hibatűrési teszt a task (konténer) szintű helyreállást mutatja be, node-kiesést nem. Több node esetén a `db` a `node.role == manager` megkötés miatt a managerhez kötött. Valódi node-függetlenséghez megosztott tároló (pl. NFS) vagy adatbázis-replikáció kellene.
- **Az adatbázis egy példányban fut** (állapottartó), így nem skálázható horizontálisan.
- **A TryCloudflare URL ideiglenes,** minden indításkor változik, és SLA nélküli, csak teszteléshez való szolgáltatás.
- **Nincs felhasználókezelés / authentikáció.** Ez egy demóalkalmazás, a publikus URL-en bárki rögzíthet feladatot. Ezért csak tesztadatot vigyél fel, és a bemutató után állítsd le a tunnelt.
- A séma létrehozása egyszerű `CREATE TABLE IF NOT EXISTS`, migrációs eszköz nincs.

## 10. Leállítás

```bash
./scripts/99-teardown.sh           # stack törlése, az adatok (volume) megmaradnak
./scripts/99-teardown.sh --purge   # volume és secret törlése is
docker swarm leave --force         # Swarm módból kilépés (opcionális)
```
