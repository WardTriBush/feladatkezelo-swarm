#!/usr/bin/env bash
# Swarm inicializálása és az adatbázis-jelszó secret létrehozása.
# Futtatás: ./scripts/01-swarm-init.sh   (opcionálisan: ADVERTISE_ADDR=192.168.1.10 ./scripts/01-swarm-init.sh)
set -euo pipefail

state=$(docker info --format '{{.Swarm.LocalNodeState}}')
if [ "$state" != "active" ]; then
  echo ">> Swarm inicializálása..."
  if [ -n "${ADVERTISE_ADDR:-}" ]; then
    docker swarm init --advertise-addr "$ADVERTISE_ADDR"
  else
    docker swarm init
  fi
else
  echo ">> A Swarm már aktív."
fi

docker node ls

if docker secret inspect db_password >/dev/null 2>&1; then
  echo ">> A db_password secret már létezik."
else
  echo ">> db_password secret létrehozása véletlen jelszóval..."
  # A jelszó csak a Swarm titkosított Raft-tárolójába kerül, fájlba / repóba nem.
  head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32 | docker secret create db_password -
fi

docker secret ls
