#!/usr/bin/env bash
# Saját image-ek buildelése és feltöltése a registrybe (Docker Hub).
# Előtte: docker login
# Futtatás: REGISTRY_USER=sajatnev ./scripts/02-build-push.sh
set -euo pipefail
cd "$(dirname "$0")/.."

: "${REGISTRY_USER:?Állítsd be: export REGISTRY_USER=<docker-hub-felhasználónév>}"
APP_VERSION="${APP_VERSION:-1.2.0}"

for svc in api web; do
  image="$REGISTRY_USER/feladatkezelo-$svc:$APP_VERSION"
  echo ">> Build: $image"
  docker build --provenance=false -t "$image" "./$svc"   # provenance nélkül: elkerüli a repók közti réteg-átvételt
  echo ">> Push:  $image"
  docker push "$image"
done

echo ">> Kész. Image-ek:"
docker image ls "$REGISTRY_USER/feladatkezelo-*"
