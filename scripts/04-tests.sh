#!/usr/bin/env bash
# Kötelező tesztek: funkcionális, skálázás, hibatűrés, perzisztencia.
# Minden kimenet a docs/teszt-kimenetek/ mappába is mentődik (bizonyítéknak a dokumentációhoz).
# Futtatás: ./scripts/04-tests.sh            (minden teszt)
#           ./scripts/04-tests.sh scale      (csak egy teszt: functional | scale | failover | persistence)
set -uo pipefail
cd "$(dirname "$0")/.."

STACK="${STACK:-feladat}"
URL="${URL:-http://localhost:8080}"
OUT="docs/teszt-kimenetek"
mkdir -p "$OUT"

hr()   { printf '\n==================== %s ====================\n' "$*"; }
step() { printf '\n$ %s\n' "$*"; eval "$*"; }

# Megvárja, amíg a service összes replikája fut (pl. 3/3)
wait_ready() {
  local svc="$1"
  for _ in $(seq 1 40); do
    r=$(docker service ls --filter "name=$svc" --format '{{.Replicas}}' | awk '{print $1}')
    [ "${r%/*}" = "${r#*/}" ] && [ "${r%/*}" != "0" ] && { echo "   -> $svc kész: $r"; return 0; }
    sleep 3
  done
  echo "   !! $svc nem állt helyre időben"; return 1
}

test_functional() {
  hr "1. FUNKCIONÁLIS TESZT – adat rögzítése és visszaolvasása"
  MARK="teszt-$(date +%Y%m%d-%H%M%S)"
  echo "$MARK" > "$OUT/.utolso-marker"
  step "curl -s -X POST $URL/api/tasks -H 'Content-Type: application/json' -d '{\"title\":\"$MARK\",\"description\":\"automatikus teszt\"}'"
  echo
  step "curl -s $URL/api/tasks | grep -o '\"title\":\"$MARK\"' && echo '   -> OK: a rögzített adat visszaolvasható'"
  echo
  echo "# Terheléselosztás: melyik API-replika válaszolt 6 egymás utáni kérésre"
  for _ in 1 2 3 4 5 6; do
    curl -s -D - -o /dev/null "$URL/api/info" | grep -i -E '^x-(served-by|web-host)' | tr -d '\r' | paste -sd ' '
  done
}

test_scale() {
  hr "2. SKÁLÁZÁS – ${STACK}_api 2 -> 3 replika"
  step "docker service ls --filter name=${STACK}_api"
  step "docker service scale ${STACK}_api=3"
  wait_ready "${STACK}_api"
  step "docker service ps ${STACK}_api --filter desired-state=running"
  step "docker service ls --filter name=${STACK}_api"
}

test_failover() {
  hr "3. HIBATŰRÉS – egy API task konténerének leállítása"
  step "docker service ps ${STACK}_api --filter desired-state=running"
  CID=$(docker ps -q --filter "name=${STACK}_api" | head -n 1)
  echo "# Leállítandó konténer: $CID"
  step "docker kill $CID"
  sleep 3
  step "docker service ls --filter name=${STACK}_api"
  wait_ready "${STACK}_api"
  echo "# A Swarm új taskot indított a leállított helyett (Failed / Shutdown + új Running sor):"
  step "docker service ps ${STACK}_api"
  step "curl -s $URL/api/info"
}

test_persistence() {
  hr "4. PERZISZTENCIA – az adatbázis-konténer újralétrehozása"
  MARK=$(cat "$OUT/.utolso-marker" 2>/dev/null || echo "")
  if [ -z "$MARK" ]; then
    MARK="perzisztencia-$(date +%H%M%S)"
    curl -s -X POST "$URL/api/tasks" -H 'Content-Type: application/json' -d "{\"title\":\"$MARK\"}" >/dev/null
  fi
  echo "# Ellenőrzött rekord: $MARK"
  step "docker volume ls --filter name=${STACK}_db_data"
  OLD=$(docker ps -q --filter "name=${STACK}_db")
  echo "# Régi DB konténer: $OLD – törlés (docker rm -f)"
  step "docker rm -f $OLD"
  sleep 5
  wait_ready "${STACK}_db"
  sleep 5   # a PostgreSQL elindulásához
  NEW=$(docker ps -q --filter "name=${STACK}_db")
  echo "# Új DB konténer: $NEW (eltér a régitől)"
  step "docker service ps ${STACK}_db"
  for _ in $(seq 1 10); do
    curl -s "$URL/api/tasks" | grep -q "\"title\":\"$MARK\"" && break
    sleep 3
  done
  step "curl -s $URL/api/tasks | grep -o '\"title\":\"$MARK\"' && echo '   -> OK: az adat az újralétrehozás után is megvan'"
}

run() { "test_$1" 2>&1 | tee "$OUT/$1.txt"; }

case "${1:-all}" in
  functional|scale|failover|persistence) run "$1" ;;
  all)
    run functional
    run scale
    run failover
    run persistence
    hr "KÉSZ – kimenetek: $OUT/"
    ;;
  *) echo "Használat: $0 [functional|scale|failover|persistence|all]"; exit 1 ;;
esac
