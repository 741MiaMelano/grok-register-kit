# Grok Register Kit

> Self-hosted Grok registration, temporary mail, account-pool management, and Grok2API gateway stack.

## 中文说明

### 这是什么项目

Grok Register Kit 是一套面向 VPS 的自建 Grok 注册与账号池管理部署包。它把注册控制台、临时邮箱 API、Cloudflare Email Worker、WARP、FlareSolverr、Grok2API 网关和监控入口整合在一个 Docker Compose 项目里。

本项目的注册链路基于 [509992828/grok-register](https://github.com/509992828/grok-register) 整理，API 网关现在使用 [jiujiu532/grok2api](https://github.com/jiujiu532/grok2api)。新版 Grok2API 提供 OpenAI/Anthropic 兼容接口，并支持 Grok console 系列模型和原生 multi-agent 模型。

### 有什么用

- 通过 Web 控制台创建、查看、停止和管理注册任务。
- 使用自己的域名和 Cloudflare Email Routing 接收验证码邮件。
- 将邮件转发到 VPS 临时邮箱后端并保存在 SQLite 中。
- 将注册成功得到的 SSO token 自动推送到 Grok2API 账号池。
- 通过 Grok2API 管理后台管理账号、配置、缓存和可用模型。
- 对外提供 OpenAI 兼容接口，例如 `/v1/models`、`/v1/chat/completions`、`/v1/responses`。
- 支持新版 Grok2API 的 console multi-agent 模型，例如：
  - `grok-4.20-multi-agent-low`
  - `grok-4.20-multi-agent-medium`
  - `grok-4.20-multi-agent-high`
  - `grok-4.20-multi-agent-xhigh`
- 使用 WARP 和 FlareSolverr 改善网络访问与 Cloudflare 挑战处理。

### 项目结构

- `apps/console`：注册控制台，包含任务队列、并发设置、日志、任务看门狗和 token 推送。
- `apps/temp-mail-api`：VPS 临时邮箱 API，使用 FastAPI 和 SQLite。
- `cloudflare-temp-mail-worker`：Cloudflare Email Worker，用于接收邮件并转发到 VPS 后端。
- `vendor/grok2api`：保留的 Grok2API 源码副本；生产 Compose 默认直接使用 `ghcr.io/jiujiu532/grok2api:latest` 镜像。
- `docker-compose.yml`：一键启动 WARP、FlareSolverr、Grok2API、注册控制台和临时邮箱 API。
- `deploy/nginx.example.conf`：Nginx 反向代理示例。
- `docs/`：更多部署与配置说明。
- `scripts/bootstrap.sh`：本地初始化辅助脚本。

### 部署前准备

你需要准备：

- 一台 Linux VPS。
- Docker 和 Docker Compose。
- 一个托管在 Cloudflare 的域名。
- Cloudflare Email Routing。
- 一个用于临时邮箱 Worker 的域名或子域名，例如 `mail-api.example.com`。
- 一个用于访问控制台和 Grok2API 的域名或路径，例如 `dashboard.example.com`。
- Grok2API 管理密码、临时邮箱管理密码、Worker 到 VPS 的后端密钥等运行配置。

### 快速部署

```bash
git clone <your-repo-url> grok-register-kit
cd grok-register-kit
cp .env.example .env
```

编辑 `.env`，至少确认这些配置：

```bash
BIND_IP=127.0.0.1
GROK2API_APP_KEY=<your-admin-password>
GROK_REGISTER_DEFAULT_API_TOKEN=<same-as-grok2api-app-key>
TEMP_MAIL_DOMAIN=<your-mail-domain>
TEMP_MAIL_ADMIN_PASSWORD=<your-temp-mail-admin-password>
TEMP_MAIL_BACKEND_SECRET=<worker-to-vps-secret>
TEMP_MAIL_TOKEN_SECRET=<mail-token-signing-secret>
GROK_REGISTER_DEFAULT_TEMP_MAIL_API_BASE=https://mail-api.example.com
```

启动服务：

```bash
docker compose up -d
```

默认本机入口：

- 注册控制台：`http://127.0.0.1:18600`
- Grok2API：`http://127.0.0.1:8000`
- 临时邮箱健康检查：`http://127.0.0.1:18710/health`

检查 Grok2API：

```bash
curl http://127.0.0.1:8000/health
curl -H "Authorization: Bearer <GROK2API_APP_KEY>" http://127.0.0.1:8000/v1/models
```

### 部署 Cloudflare Email Worker

```bash
cd cloudflare-temp-mail-worker
npm install
cp wrangler.example.toml wrangler.toml
```

编辑 `wrangler.toml`，配置 Worker 名称、邮箱域名、后端转发地址和路由。然后写入密钥并部署：

```bash
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put BACKEND_SECRET
npx wrangler secret put TOKEN_SECRET
npx wrangler deploy
```

在 Cloudflare Email Routing 中，将你的邮箱域名 catch-all 路由到这个 Worker。

### 反向代理

生产环境建议只把服务绑定在 `127.0.0.1`，再用 Nginx 或其他反向代理公开访问。可以参考 `deploy/nginx.example.conf`。

常见转发关系：

```text
/grok-console/ -> http://127.0.0.1:18600/
/grok2api/     -> http://127.0.0.1:8000/
/__temp_mail_backend/ -> http://127.0.0.1:18710/
```

Cloudflare Worker 会携带 `x-backend-secret` 请求临时邮箱后端，生产环境不要直接暴露内部端口。

### 推荐部署顺序

1. 准备 VPS，安装 Docker / Docker Compose。
2. 克隆项目并创建 `.env`。
3. 填写域名、密码、端口和临时邮箱配置。
4. 执行 `docker compose up -d`。
5. 配置 Nginx 反向代理。
6. 部署 Cloudflare Email Worker。
7. 配置 Cloudflare Email Routing。
8. 打开注册控制台，先用小批量任务测试。
9. 确认邮件、验证码、注册、token 推送和 Grok2API 账号池都正常后，再逐步提高并发。

### 重要说明

- 当前 Compose 默认使用 `ghcr.io/jiujiu532/grok2api:latest`。
- 注册控制台默认推送地址是 `http://grok2api:8000/admin/api/tokens`。
- 推荐第三方客户端优先使用 console 模型和原生 multi-agent 模型。
- 旧的本地 `grok-4.20-multi-agent-4/8/16` 聚合逻辑已移除，避免和新版 Grok2API 自带多代理能力冲突。
- 不要提交 `.env`、`runtime/`、数据库、日志或真实 token；这些路径已在 `.gitignore` 中排除。

## English Guide

### What Is This Project

Grok Register Kit is a self-hosted VPS deployment kit for Grok registration and account-pool management. It combines a registration console, temporary mail API, Cloudflare Email Worker, WARP, FlareSolverr, Grok2API gateway, and monitoring entry points in one Docker Compose stack.

The registration flow is organized from [509992828/grok-register](https://github.com/509992828/grok-register). The API gateway now uses [jiujiu532/grok2api](https://github.com/jiujiu532/grok2api), which provides OpenAI/Anthropic-compatible endpoints and supports Grok console models plus native multi-agent models.

### What It Does

- Manage registration tasks from a web console.
- Receive verification emails through Cloudflare Email Routing.
- Forward mail to a VPS temporary mail backend and store it in SQLite.
- Push successful SSO tokens into the Grok2API account pool.
- Manage accounts, config, cache, and models through the Grok2API admin UI.
- Expose OpenAI-compatible endpoints such as `/v1/models`, `/v1/chat/completions`, and `/v1/responses`.
- Support native Grok2API console multi-agent models, including:
  - `grok-4.20-multi-agent-low`
  - `grok-4.20-multi-agent-medium`
  - `grok-4.20-multi-agent-high`
  - `grok-4.20-multi-agent-xhigh`
- Use WARP and FlareSolverr to improve network access and Cloudflare challenge handling.

### Project Layout

- `apps/console`: registration console with task queue, concurrency settings, logs, watchdog recovery, and token push.
- `apps/temp-mail-api`: FastAPI-based temporary mail backend using SQLite.
- `cloudflare-temp-mail-worker`: Cloudflare Email Worker that receives emails and forwards them to the VPS backend.
- `vendor/grok2api`: retained Grok2API source copy; production Compose uses `ghcr.io/jiujiu532/grok2api:latest` by default.
- `docker-compose.yml`: starts WARP, FlareSolverr, Grok2API, console, and temp mail API.
- `deploy/nginx.example.conf`: example Nginx reverse proxy config.
- `docs/`: additional docs.
- `scripts/bootstrap.sh`: local bootstrap helper.

### Requirements

- A Linux VPS.
- Docker and Docker Compose.
- A Cloudflare-managed domain.
- Cloudflare Email Routing.
- A domain or subdomain for the temporary mail Worker, for example `mail-api.example.com`.
- A domain or path for the console and Grok2API, for example `dashboard.example.com`.
- Runtime secrets such as Grok2API admin key, temp mail admin password, and Worker-to-VPS backend secret.

### Quick Start

```bash
git clone <your-repo-url> grok-register-kit
cd grok-register-kit
cp .env.example .env
```

Edit `.env` and at least verify:

```bash
BIND_IP=127.0.0.1
GROK2API_APP_KEY=<your-admin-password>
GROK_REGISTER_DEFAULT_API_TOKEN=<same-as-grok2api-app-key>
TEMP_MAIL_DOMAIN=<your-mail-domain>
TEMP_MAIL_ADMIN_PASSWORD=<your-temp-mail-admin-password>
TEMP_MAIL_BACKEND_SECRET=<worker-to-vps-secret>
TEMP_MAIL_TOKEN_SECRET=<mail-token-signing-secret>
GROK_REGISTER_DEFAULT_TEMP_MAIL_API_BASE=https://mail-api.example.com
```

Start the stack:

```bash
docker compose up -d
```

Default local URLs:

- Console: `http://127.0.0.1:18600`
- Grok2API: `http://127.0.0.1:8000`
- Temporary mail health check: `http://127.0.0.1:18710/health`

Check Grok2API:

```bash
curl http://127.0.0.1:8000/health
curl -H "Authorization: Bearer <GROK2API_APP_KEY>" http://127.0.0.1:8000/v1/models
```

### Deploy The Cloudflare Email Worker

```bash
cd cloudflare-temp-mail-worker
npm install
cp wrangler.example.toml wrangler.toml
```

Edit `wrangler.toml` with your Worker name, mail domain, backend forwarding URL, and route. Then set secrets and deploy:

```bash
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put BACKEND_SECRET
npx wrangler secret put TOKEN_SECRET
npx wrangler deploy
```

In Cloudflare Email Routing, route catch-all mail for your domain to this Worker.

### Reverse Proxy

For production, bind services to `127.0.0.1` and expose them through Nginx or another reverse proxy. See `deploy/nginx.example.conf`.

Common proxy mapping:

```text
/grok-console/ -> http://127.0.0.1:18600/
/grok2api/     -> http://127.0.0.1:8000/
/__temp_mail_backend/ -> http://127.0.0.1:18710/
```

The Worker calls the temporary mail backend with `x-backend-secret`. Do not expose internal ports directly in production.

### Recommended Deployment Order

1. Prepare the VPS and install Docker / Docker Compose.
2. Clone this repository and create `.env`.
3. Fill in domains, passwords, ports, and temporary mail config.
4. Run `docker compose up -d`.
5. Configure Nginx reverse proxy.
6. Deploy the Cloudflare Email Worker.
7. Configure Cloudflare Email Routing.
8. Open the registration console and start with small test batches.
9. After mail delivery, verification, registration, token push, and Grok2API account display all work, increase concurrency gradually.

### Notes

- The default Compose image is `ghcr.io/jiujiu532/grok2api:latest`.
- The default token push endpoint is `http://grok2api:8000/admin/api/tokens`.
- For third-party clients, prefer console models and native multi-agent models.
- The old local `grok-4.20-multi-agent-4/8/16` fan-out implementation has been removed to avoid conflicts with upstream Grok2API multi-agent support.
- Never commit `.env`, `runtime/`, databases, logs, or real tokens. These paths are excluded by `.gitignore`.
