const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: JSON_HEADERS
  });
}

function text(data, status = 200) {
  return new Response(data, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}

function nowIso() {
  return new Date().toISOString();
}

function randomId(bytes = 16) {
  const array = new Uint8Array(bytes);
  crypto.getRandomValues(array);
  return [...array].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function base64UrlEncode(bytes) {
  const binary = String.fromCharCode(...bytes);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value) {
  const padded = String(value).replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function hmacKey(env) {
  const secret = env.TOKEN_SECRET || env.ADMIN_PASSWORD || env.SITE_PASSWORD;
  if (!secret) return null;
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function signToken(payload, env) {
  const key = await hmacKey(env);
  if (!key) throw new Error("token_secret_not_configured");
  const body = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return `v1.${body}.${base64UrlEncode(new Uint8Array(signature))}`;
}

async function verifySignedToken(token, env) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const key = await hmacKey(env);
  if (!key) return null;
  const signature = base64UrlDecode(parts[2]);
  const ok = await crypto.subtle.verify("HMAC", key, signature, new TextEncoder().encode(parts[1]));
  if (!ok) return null;
  const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1])));
  if (!payload.address || Number(payload.exp || 0) <= Math.floor(Date.now() / 1000)) return null;
  return normalizeAddress(payload.address);
}

function normalizeDomain(value) {
  return String(value || "").trim().toLowerCase().replace(/^@+/, "");
}

function normalizeAddress(value) {
  return String(value || "").trim().toLowerCase();
}

function safeLocalPart(value) {
  const local = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._+-]/g, "")
    .replace(/^[._+-]+|[._+-]+$/g, "");
  if (local.length >= 3 && local.length <= 48) return local;
  return `m${Date.now().toString(36)}${randomId(4)}`;
}

function ttl(env) {
  const value = Number.parseInt(env.TOKEN_TTL_SECONDS || "86400", 10);
  return Number.isFinite(value) && value > 0 ? value : 86400;
}

function maxMails(env) {
  const value = Number.parseInt(env.MAX_MAILS_PER_BOX || "80", 10);
  return Number.isFinite(value) && value > 0 ? value : 80;
}

function backendBase(env) {
  return String(env.BACKEND_BASE || "").replace(/\/+$/, "");
}

function requireBackendConfig(env) {
  if (!backendBase(env)) throw new Error("backend_base_not_configured");
  if (!env.BACKEND_SECRET) throw new Error("backend_secret_not_configured");
}

async function proxyToBackend(request, env, path) {
  requireBackendConfig(env);
  const sourceUrl = new URL(request.url);
  const targetUrl = `${backendBase(env)}${path}${sourceUrl.search}`;
  const headers = new Headers(request.headers);
  headers.set("x-backend-secret", env.BACKEND_SECRET);
  return fetch(targetUrl, {
    method: request.method,
    headers,
    body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
    redirect: "manual"
  });
}

function requireSiteAuth(request, env) {
  if (!env.SITE_PASSWORD) return null;
  if (request.headers.get("x-custom-auth") === env.SITE_PASSWORD) return null;
  return json({ error: "invalid_site_auth" }, 401);
}

function requireAdminAuth(request, env) {
  const siteError = requireSiteAuth(request, env);
  if (siteError) return siteError;
  if (!env.ADMIN_PASSWORD) return json({ error: "admin_password_not_configured" }, 500);
  if (request.headers.get("x-admin-auth") === env.ADMIN_PASSWORD) return null;
  return json({ error: "invalid_admin_auth" }, 401);
}

async function addressFromBearer(request, env) {
  const siteError = requireSiteAuth(request, env);
  if (siteError) return { error: siteError };

  const raw = request.headers.get("authorization") || "";
  const match = raw.match(/^Bearer\s+(.+)$/i);
  if (!match) return { error: json({ error: "missing_bearer_token" }, 401) };

  const token = match[1].trim();
  const signedAddress = await verifySignedToken(token, env);
  if (signedAddress) return { token, address: signedAddress };

  // Backward compatibility for tokens issued before stateless signed tokens.
  const address = await env.MAIL_STORE.get(`token:${token}`);
  if (!address) return { error: json({ error: "invalid_or_expired_token" }, 401) };
  return { token, address: normalizeAddress(address) };
}

async function parseJson(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

async function createAddress(request, env) {
  if (backendBase(env)) return proxyToBackend(request, env, "/admin/new_address");

  const authError = requireAdminAuth(request, env);
  if (authError) return authError;

  const body = await parseJson(request);
  const allowedDomain = normalizeDomain(env.MAIL_DOMAIN);
  const requestedDomain = normalizeDomain(body.domain || allowedDomain);
  if (!allowedDomain) return json({ error: "mail_domain_not_configured" }, 500);
  if (requestedDomain !== allowedDomain) {
    return json({ error: "domain_not_allowed", allowedDomain }, 400);
  }

  const local = safeLocalPart(body.name);
  const address = `${local}@${allowedDomain}`;
  const createdAt = nowIso();
  const expirationTtl = ttl(env);
  const token = await signToken({
    address,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + expirationTtl
  }, env);

  return json({
    address,
    jwt: token,
    password: "",
    expiresIn: expirationTtl,
    createdAt
  });
}

async function listMails(request, env) {
  if (backendBase(env)) return proxyToBackend(request, env, "/api/mails");

  const auth = await addressFromBearer(request, env);
  if (auth.error) return auth.error;

  const url = new URL(request.url);
  const limit = Math.min(Number.parseInt(url.searchParams.get("limit") || "20", 10) || 20, 100);
  const offset = Number.parseInt(url.searchParams.get("offset") || "0", 10) || 0;
  const listed = await env.MAIL_STORE.list({ prefix: `mail:${auth.address}:`, limit: maxMails(env) });
  const rows = [];
  for (const key of listed.keys) {
    const item = await env.MAIL_STORE.get(key.name, "json");
    if (!item) continue;
    rows.push({
      id: item.id,
      subject: item.subject || "",
      from: item.from || "",
      to: item.to || auth.address,
      createdAt: item.createdAt
    });
  }
  rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return json({ results: rows.slice(offset, offset + limit), total: rows.length });
}

async function mailDetail(request, env, id) {
  if (backendBase(env)) return proxyToBackend(request, env, `/api/mail/${encodeURIComponent(id)}`);

  const auth = await addressFromBearer(request, env);
  if (auth.error) return auth.error;
  const safeId = String(id || "").replace(/[^a-zA-Z0-9._:-]/g, "");
  if (!safeId) return json({ error: "missing_message_id" }, 400);
  const item = await env.MAIL_STORE.get(`mail:${auth.address}:${safeId}`, "json");
  if (!item) return json({ error: "message_not_found" }, 404);
  return json(item);
}

async function settings(request, env) {
  const url = new URL(request.url);
  return json({
    api_base: url.origin,
    domains: [normalizeDomain(env.MAIL_DOMAIN)].filter(Boolean),
    defaultDomains: normalizeDomain(env.MAIL_DOMAIN),
    needAuth: true,
    provider: { type: backendBase(env) ? "vps_sqlite_temp_mail" : "cloudflare_worker_temp_mail" },
    routes: {
      create: "/admin/new_address",
      mails: "/api/mails",
      mail: "/api/mail/<id>"
    }
  });
}

function subjectFromHeaders(headers) {
  try {
    return headers.get("subject") || "";
  } catch {
    return "";
  }
}

async function saveIncomingMail(message, env) {
  const to = normalizeAddress(message.to);
  const raw = await new Response(message.raw).text();
  const id = `${Date.now()}-${randomId(6)}`;
  const createdAt = nowIso();
  const subject = subjectFromHeaders(message.headers);
  const item = {
    id,
    from: message.from || "",
    to,
    subject,
    text: raw,
    raw,
    html: "",
    source: raw,
    createdAt,
    headers: [...message.headers.entries()]
  };
  await env.MAIL_STORE.put(
    `mail:${to}:${id}`,
    JSON.stringify(item),
    { expirationTtl: ttl(env) }
  );
}

async function forwardIncomingMail(message, env) {
  requireBackendConfig(env);
  const raw = await new Response(message.raw).text();
  const id = `${Date.now()}-${randomId(6)}`;
  const payload = {
    id,
    to: normalizeAddress(message.to),
    sender: message.from || "",
    subject: subjectFromHeaders(message.headers),
    raw,
    headers: [...message.headers.entries()]
  };
  const response = await fetch(`${backendBase(env)}/internal/incoming`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-backend-secret": env.BACKEND_SECRET
    },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    throw new Error(`backend_incoming_failed:${response.status}:${await response.text()}`);
  }
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/health") return json({ ok: true, time: nowIso() });
      if (url.pathname === "/api/settings" || url.pathname === "/open_api/settings") {
        return settings(request, env);
      }
      if (request.method === "POST" && url.pathname === "/admin/new_address") {
        return createAddress(request, env);
      }
      if (request.method === "GET" && url.pathname === "/api/mails") {
        return listMails(request, env);
      }
      const match = url.pathname.match(/^\/api\/mail\/([^/]+)$/);
      if (request.method === "GET" && match) {
        return mailDetail(request, env, match[1]);
      }
      return json({ error: "not_found" }, 404);
    } catch (error) {
      return json({
        error: "worker_exception",
        message: error && error.message ? error.message : String(error)
      }, 500);
    }
  },

  async email(message, env, ctx) {
    const op = backendBase(env) ? forwardIncomingMail(message, env) : saveIncomingMail(message, env);
    ctx.waitUntil(op.catch((error) => console.error("saveIncomingMail failed", error)));
  }
};
