#!/usr/bin/env bash
# Nyilvános HTTPS URL a Cloudflare Quick Tunnel (TryCloudflare) segítségével – ingyenes, regisztráció nélkül.
# Előfeltétel: cloudflared telepítve
#   Windows: winget install --id Cloudflare.cloudflared
#   macOS:   brew install cloudflared
#   Linux:   https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
#
# A kimenetben megjelenik egy https://<véletlen-név>.trycloudflare.com cím – ez a nyilvános URL.
# Az URL ideiglenes: minden indításkor új cím jön. A bemutató után Ctrl+C-vel állítsd le.
set -euo pipefail
cloudflared tunnel --url "${URL:-http://localhost:8080}"
