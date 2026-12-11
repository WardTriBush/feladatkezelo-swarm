#!/usr/bin/env bash
# Stack eltávolítása. Az adat-volume alapból MEGMARAD.
# Futtatás: ./scripts/99-teardown.sh            (volume marad)
#           ./scripts/99-teardown.sh --purge    (volume és secret is törlődik)
set -euo pipefail
STACK="${STACK:-feladat}"

docker stack rm "$STACK"

if [ "${1:-}" = "--purge" ]; then
  echo ">> Várakozás a konténerek leállására..."
  sleep 15
  docker volume rm "${STACK}_db_data" || true
  docker secret rm db_password || true
fi
