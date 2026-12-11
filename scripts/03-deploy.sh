#!/usr/bin/env bash
# Stack telepítése / frissítése a Swarmra (manager node-on futtatandó).
# Futtatás: REGISTRY_USER=sajatnev ./scripts/03-deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

: "${REGISTRY_USER:?Állítsd be: export REGISTRY_USER=<docker-hub-felhasználónév>}"
export REGISTRY_USER
export APP_VERSION="${APP_VERSION:-1.2.0}"
STACK="${STACK:-feladat}"

docker stack deploy -c stack.yml --with-registry-auth "$STACK"

echo ">> Várakozás, amíg minden replika elindul..."
for i in $(seq 1 60); do
  not_ready=$(docker stack services "$STACK" --format '{{.Replicas}}' | awk -F'[/ ]' '$1 != $2' | wc -l)
  [ "$not_ready" -eq 0 ] && break
  sleep 3
done

docker stack services "$STACK"
echo
docker stack ps "$STACK" --no-trunc --format 'table {{.Name}}\t{{.Node}}\t{{.CurrentState}}\t{{.Error}}'
echo
echo ">> Az alkalmazás: http://localhost:8080"
