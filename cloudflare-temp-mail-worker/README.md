# Grok Register temp mail worker

Lightweight Cloudflare Email Worker API compatible with `grok-register`.

## HTTP API

- `POST /admin/new_address`
  - header: `x-admin-auth: <ADMIN_PASSWORD>`
  - body: `{"name":"abc123","domain":"example.com"}`
  - returns: `{"address":"abc123@example.com","jwt":"opaque-token"}`
- `GET /api/mails`
  - header: `Authorization: Bearer <jwt>`
- `GET /api/mail/<id>`
  - header: `Authorization: Bearer <jwt>`
- `GET /health`
- `GET /api/settings`

## Required Worker secrets

- `ADMIN_PASSWORD`: required for creating new inboxes.
- `BACKEND_SECRET`: required when forwarding mail to the VPS SQLite backend.
- `SITE_PASSWORD`: optional. If set, callers must provide `x-custom-auth`.

## Deploy outline

```bash
npm install
cp wrangler.example.toml wrangler.toml
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put BACKEND_SECRET
npx wrangler deploy
```

In Cloudflare Email Routing, add a catch-all or address route that sends mail for your domain to this Worker.
