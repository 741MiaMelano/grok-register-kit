#!/usr/bin/env bash
set -euo pipefail

: "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN}"
: "${ADMIN_PASSWORD:?set ADMIN_PASSWORD}"
MAIL_DOMAIN="${MAIL_DOMAIN:-example.com}"
SITE_PASSWORD="${SITE_PASSWORD:-}"

cd "$(dirname "$0")/.."
npm install

KV_OUTPUT="$(npx wrangler kv namespace create MAIL_STORE 2>&1 || true)"
KV_ID="$(printf '%s\n' "$KV_OUTPUT" | sed -n 's/.*id = "\([^"]*\)".*/\1/p' | head -n1)"
if [ -z "$KV_ID" ]; then
  KV_ID="$(printf '%s\n' "$KV_OUTPUT" | sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)"
fi
if [ -z "$KV_ID" ]; then
  printf 'Could not parse KV namespace id from wrangler output:\n%s\n' "$KV_OUTPUT" >&2
  exit 1
fi

sed \
  -e "s/replace-with-kv-namespace-id/$KV_ID/g" \
  -e "s/MAIL_DOMAIN = \"example.com\"/MAIL_DOMAIN = \"$MAIL_DOMAIN\"/g" \
  wrangler.example.toml > wrangler.toml

printf '%s' "$ADMIN_PASSWORD" | npx wrangler secret put ADMIN_PASSWORD
if [ -n "$SITE_PASSWORD" ]; then
  printf '%s' "$SITE_PASSWORD" | npx wrangler secret put SITE_PASSWORD
fi

npx wrangler deploy
