import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from email import policy
from email.parser import BytesParser
from pathlib import Path

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel


APP = FastAPI(title="Grok Temp Mail API")

DATA_DIR = Path(os.getenv("TEMP_MAIL_DATA_DIR", "/workspace/runtime/temp-mail-api"))
DB_PATH = DATA_DIR / "mail.sqlite3"
MAIL_DOMAIN = os.getenv("TEMP_MAIL_DOMAIN", "example.com").strip().lower().lstrip("@")
ADMIN_PASSWORD = os.getenv("TEMP_MAIL_ADMIN_PASSWORD", "")
BACKEND_SECRET = os.getenv("TEMP_MAIL_BACKEND_SECRET", "")
TOKEN_SECRET = os.getenv("TEMP_MAIL_TOKEN_SECRET") or ADMIN_PASSWORD or BACKEND_SECRET
TOKEN_TTL_SECONDS = int(os.getenv("TEMP_MAIL_TOKEN_TTL_SECONDS", "86400"))
MAX_MAILS_PER_BOX = int(os.getenv("TEMP_MAIL_MAX_MAILS_PER_BOX", "80"))


class CreateAddressBody(BaseModel):
    name: str | None = None
    domain: str | None = None


class IncomingMailBody(BaseModel):
    id: str | None = None
    to: str
    sender: str | None = None
    subject: str | None = None
    raw: str
    headers: list[list[str]] | None = None


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def normalize_domain(value: str | None) -> str:
    return (value or "").strip().lower().lstrip("@")


def normalize_address(value: str | None) -> str:
    return (value or "").strip().lower()


def safe_local_part(value: str | None) -> str:
    local = re.sub(r"[^a-z0-9._+-]", "", (value or "").strip().lower())
    local = re.sub(r"^[._+-]+|[._+-]+$", "", local)
    if 3 <= len(local) <= 48:
        return local
    return f"m{int(time.time() * 1000):x}{secrets.token_hex(4)}"


def b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def b64url_decode(data: str) -> bytes:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))


def sign_token(address: str) -> str:
    if not TOKEN_SECRET:
        raise HTTPException(status_code=500, detail="token_secret_not_configured")
    payload = {
        "address": address,
        "iat": int(time.time()),
        "exp": int(time.time()) + TOKEN_TTL_SECONDS,
    }
    body = b64url_encode(json.dumps(payload, separators=(",", ":")).encode())
    sig = hmac.new(TOKEN_SECRET.encode(), body.encode(), hashlib.sha256).digest()
    return f"v1.{body}.{b64url_encode(sig)}"


def verify_token(token: str) -> str | None:
    try:
        prefix, body, sig = token.split(".", 2)
        if prefix != "v1":
            return None
        expected = hmac.new(TOKEN_SECRET.encode(), body.encode(), hashlib.sha256).digest()
        if not hmac.compare_digest(expected, b64url_decode(sig)):
            return None
        payload = json.loads(b64url_decode(body))
        if int(payload.get("exp", 0)) <= int(time.time()):
            return None
        return normalize_address(payload.get("address"))
    except Exception:
        return None


def require_admin(x_admin_auth: str | None) -> None:
    if not ADMIN_PASSWORD:
        raise HTTPException(status_code=500, detail="admin_password_not_configured")
    if not hmac.compare_digest(x_admin_auth or "", ADMIN_PASSWORD):
        raise HTTPException(status_code=401, detail="invalid_admin_auth")


def require_backend(x_backend_secret: str | None) -> None:
    if not BACKEND_SECRET:
        raise HTTPException(status_code=500, detail="backend_secret_not_configured")
    if not hmac.compare_digest(x_backend_secret or "", BACKEND_SECRET):
        raise HTTPException(status_code=401, detail="invalid_backend_secret")


def address_from_auth(authorization: str | None) -> str:
    match = re.match(r"^Bearer\s+(.+)$", authorization or "", re.I)
    if not match:
        raise HTTPException(status_code=401, detail="missing_bearer_token")
    address = verify_token(match.group(1).strip())
    if not address:
        raise HTTPException(status_code=401, detail="invalid_or_expired_token")
    return address


@contextmanager
def db():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=30000")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with db() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS mailboxes (
              address TEXT PRIMARY KEY,
              created_at TEXT NOT NULL,
              expires_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS mails (
              id TEXT PRIMARY KEY,
              address TEXT NOT NULL,
              sender TEXT,
              subject TEXT,
              raw TEXT NOT NULL,
              text TEXT NOT NULL,
              html TEXT NOT NULL DEFAULT '',
              headers TEXT NOT NULL DEFAULT '[]',
              created_at TEXT NOT NULL,
              expires_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_mails_address_created ON mails(address, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_mails_expires ON mails(expires_at);
            CREATE INDEX IF NOT EXISTS idx_mailboxes_expires ON mailboxes(expires_at);
            """
        )


@APP.on_event("startup")
def startup() -> None:
    init_db()


@APP.exception_handler(HTTPException)
async def http_error(_request: Request, exc: HTTPException):
    detail = exc.detail if isinstance(exc.detail, str) else "request_failed"
    return JSONResponse({"error": detail}, status_code=exc.status_code)


@APP.get("/health")
def health():
    with db() as conn:
        mailboxes = conn.execute("SELECT COUNT(*) FROM mailboxes WHERE expires_at > ?", (int(time.time()),)).fetchone()[0]
        mails = conn.execute("SELECT COUNT(*) FROM mails WHERE expires_at > ?", (int(time.time()),)).fetchone()[0]
    return {"ok": True, "time": now_iso(), "provider": "vps_sqlite_temp_mail", "mailboxes": mailboxes, "mails": mails}


@APP.get("/api/settings")
@APP.get("/open_api/settings")
def settings(request: Request):
    return {
        "api_base": str(request.base_url).rstrip("/"),
        "domains": [MAIL_DOMAIN],
        "defaultDomains": MAIL_DOMAIN,
        "needAuth": True,
        "provider": {"type": "vps_sqlite_temp_mail"},
        "routes": {
            "create": "/admin/new_address",
            "mails": "/api/mails",
            "mail": "/api/mail/<id>",
        },
    }


@APP.post("/admin/new_address")
def create_address(body: CreateAddressBody, x_admin_auth: str | None = Header(default=None)):
    require_admin(x_admin_auth)
    requested_domain = normalize_domain(body.domain or MAIL_DOMAIN)
    if requested_domain != MAIL_DOMAIN:
        raise HTTPException(status_code=400, detail="domain_not_allowed")
    address = f"{safe_local_part(body.name)}@{MAIL_DOMAIN}"
    created_at = now_iso()
    expires_at = int(time.time()) + TOKEN_TTL_SECONDS
    token = sign_token(address)
    with db() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO mailboxes(address, created_at, expires_at) VALUES (?, ?, ?)",
            (address, created_at, expires_at),
        )
    return {"address": address, "jwt": token, "password": "", "expiresIn": TOKEN_TTL_SECONDS, "createdAt": created_at}


@APP.get("/api/mails")
def list_mails(authorization: str | None = Header(default=None), limit: int = 20, offset: int = 0):
    address = address_from_auth(authorization)
    limit = max(1, min(int(limit or 20), 100))
    offset = max(0, int(offset or 0))
    with db() as conn:
        rows = conn.execute(
            """
            SELECT id, subject, sender, address, created_at
            FROM mails
            WHERE address = ? AND expires_at > ?
            ORDER BY created_at DESC
            LIMIT ? OFFSET ?
            """,
            (address, int(time.time()), limit, offset),
        ).fetchall()
        total = conn.execute(
            "SELECT COUNT(*) FROM mails WHERE address = ? AND expires_at > ?",
            (address, int(time.time())),
        ).fetchone()[0]
    return {
        "results": [
            {"id": row["id"], "subject": row["subject"] or "", "from": row["sender"] or "", "to": row["address"], "createdAt": row["created_at"]}
            for row in rows
        ],
        "total": total,
    }


@APP.get("/api/mail/{mail_id}")
def mail_detail(mail_id: str, authorization: str | None = Header(default=None)):
    address = address_from_auth(authorization)
    safe_id = re.sub(r"[^a-zA-Z0-9._:-]", "", mail_id)
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM mails WHERE id = ? AND address = ? AND expires_at > ?",
            (safe_id, address, int(time.time())),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="message_not_found")
    return {
        "id": row["id"],
        "from": row["sender"] or "",
        "to": row["address"],
        "subject": row["subject"] or "",
        "text": row["text"],
        "raw": row["raw"],
        "html": row["html"] or "",
        "source": row["raw"],
        "createdAt": row["created_at"],
        "headers": json.loads(row["headers"] or "[]"),
    }


@APP.post("/internal/incoming")
def incoming_mail(body: IncomingMailBody, x_backend_secret: str | None = Header(default=None)):
    require_backend(x_backend_secret)
    address = normalize_address(body.to)
    raw = body.raw
    subject = body.subject or ""
    sender = body.sender or ""
    try:
        msg = BytesParser(policy=policy.default).parsebytes(raw.encode("utf-8", errors="replace"))
        subject = subject or str(msg.get("subject", ""))
        sender = sender or str(msg.get("from", ""))
    except Exception:
        pass
    mail_id = re.sub(r"[^a-zA-Z0-9._:-]", "", body.id or "") or f"{int(time.time() * 1000)}-{secrets.token_hex(6)}"
    created_at = now_iso()
    expires_at = int(time.time()) + TOKEN_TTL_SECONDS
    with db() as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO mails(id, address, sender, subject, raw, text, html, headers, created_at, expires_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (mail_id, address, sender, subject, raw, raw, "", json.dumps(body.headers or []), created_at, expires_at),
        )
        conn.execute(
            "DELETE FROM mails WHERE address = ? AND id NOT IN (SELECT id FROM mails WHERE address = ? ORDER BY created_at DESC LIMIT ?)",
            (address, address, MAX_MAILS_PER_BOX),
        )
        conn.execute("DELETE FROM mails WHERE expires_at <= ?", (int(time.time()),))
        conn.execute("DELETE FROM mailboxes WHERE expires_at <= ?", (int(time.time()),))
    return {"ok": True, "id": mail_id, "address": address}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(APP, host=os.getenv("TEMP_MAIL_HOST", "0.0.0.0"), port=int(os.getenv("TEMP_MAIL_PORT", "18710")))
