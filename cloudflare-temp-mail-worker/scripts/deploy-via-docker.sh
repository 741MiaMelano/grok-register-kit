#!/usr/bin/env bash
set -euo pipefail

: "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN}"
: "${ADMIN_PASSWORD:?set ADMIN_PASSWORD}"

cd "$(dirname "$0")/.."
docker run --rm -i \
  -e CLOUDFLARE_API_TOKEN \
  -e ADMIN_PASSWORD \
  -e SITE_PASSWORD="${SITE_PASSWORD:-}" \
  -e MAIL_DOMAIN="${MAIL_DOMAIN:-example.com}" \
  -v "$PWD:/work" \
  -w /work \
  node:20-bookworm \
  bash scripts/deploy-with-token.sh
