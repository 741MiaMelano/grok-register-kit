#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

random_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 24
  else
    python3 - <<'PY'
import secrets
print(secrets.token_hex(24))
PY
  fi
}

if [[ ! -f .env ]]; then
  cp .env.example .env
  python3 - <<'PY'
from pathlib import Path
import secrets

path = Path(".env")
text = path.read_text()
replacements = {
    "change-this-admin-password": secrets.token_urlsafe(24),
    "change-this-temp-mail-admin-password": secrets.token_urlsafe(24),
    "change-this-worker-to-vps-secret": secrets.token_urlsafe(32),
    "change-this-token-signing-secret": secrets.token_urlsafe(32),
}
for old, new in replacements.items():
    text = text.replace(old, new)
path.write_text(text)
PY
  echo "Created .env with generated local secrets."
else
  echo ".env already exists; keeping it."
fi

docker compose up -d --build
echo
echo "Console:   http://127.0.0.1:${GROK_STACK_CONSOLE_PORT:-18600}"
echo "grok2api:  http://127.0.0.1:${GROK2API_HOST_PORT:-8000}"
echo "Temp mail: http://127.0.0.1:${TEMP_MAIL_HOST_PORT:-18710}/health"
