# Deployment

## Local development

```bash
# API (from backend/)
cd backend
npm install
npm run infra:up                                   # MongoDB rs0 :27018, Redis :6380
cp .env.example .env
npm run dev                                        # http://localhost:4000

# Web app (from frontend/, in a second terminal)
cd frontend
npm install
npm run dev                                        # http://localhost:3000
```

## API + dependencies in Docker (from backend/)

```bash
docker compose up -d --build                       # mongo, redis, backend
curl http://localhost:4000/api/v1/health/ready
docker compose down                                # keep data
docker compose down -v                             # also delete volumes
```

### Services

| Service   | Image              | Notes                                                                                                                                                 |
| --------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mongo`   | `mongo:8.2`        | `--replSet rs0`. The healthcheck runs `init-replica-set.js`, which initiates the set on first boot and only reports healthy once the node is PRIMARY. |
| `redis`   | `redis:7.4-alpine` | AOF persistence; `maxmemory-policy noeviction`, which BullMQ requires                                                                                 |
| `backend` | built locally      | Starts only after `mongo` and `redis` are healthy; healthcheck hits `/health/ready`                                                                   |

All host ports are bound to `127.0.0.1`.

## Backend image

`backend/Dockerfile` (build context `backend/`) is a multi-stage build:

1. `build`: `npm ci` (with dev deps) and compile TypeScript to `dist/`.
2. `prod-deps`: `npm ci --omit=dev`.
3. `runtime`: `node:22-alpine`, non-root `node` user, only compiled output + production `node_modules`.

Entrypoint: `node --enable-source-maps dist/server.js`.

### Graceful shutdown

On `SIGTERM` / `SIGINT`:

1. Readiness flips to `503` (`lifecycle` check), so load balancers stop sending traffic.
2. HTTP server stops accepting connections and closes idle keep-alive sockets; in-flight requests finish.
3. Redis, then MongoDB connections close.
4. Process exits `0`. If any step fails it exits `1`, and it force-exits after `SHUTDOWN_TIMEOUT_MS`.

Server timeouts: `keepAliveTimeout` 65s (longer than typical 60s LB idle timeouts, which prevents 502s), `headersTimeout` 66s, `requestTimeout` 30s.

## Production targets (Phase 10)

| Component | Target                                                          | Notes                                                                                                                                                                                                                                                               |
| --------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend  | Vercel                                                          | Set `NEXT_PUBLIC_API_URL`; optional `API_URL_INTERNAL`                                                                                                                                                                                                              |
| API       | Render or AWS (ECS/Fargate or App Runner) from the Docker image | Set `TRUST_PROXY=1` behind one LB; liveness → `/api/v1/health/live`, readiness → `/api/v1/health/ready`                                                                                                                                                             |
| MongoDB   | MongoDB Atlas                                                   | Replica set; `MONGODB_AUTO_INDEX=false`; indexes built by a migration script                                                                                                                                                                                        |
| Redis     | Managed Redis (Upstash / ElastiCache / Render Key Value)        | Must allow `noeviction` for BullMQ; use `rediss://`. Shared by rate limits and BullMQ jobs (checkout expiry; the worker runs inside the API by default)                                                                                                             |
| Files     | Cloudinary                                                      | Set `CLOUDINARY_CLOUD_NAME` / `_API_KEY` / `_API_SECRET` (required in production). Free plan: raw files ≤ 10 MB                                                                                                                                                     |
| Payments  | Razorpay                                                        | Set `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` (required in production; `rzp_live_...` in production, `rzp_test_...` elsewhere). Keep auto-capture off: PayFlow captures itself                                                                                      |
| Payments  | Stripe (optional)                                               | Set `STRIPE_SECRET_KEY` / `STRIPE_PUBLISHABLE_KEY` (`sk_live_`/`pk_live_` in production). PaymentIntents are created with manual capture; a restricted key (`rk_`) needs PaymentIntents, Charges and Refunds write access                                           |
| Webhooks  | Razorpay and Stripe dashboards                                  | Point them at `https://<api>/api/v1/webhooks/razorpay` and `/webhooks/stripe` and set `RAZORPAY_WEBHOOK_SECRET` / `STRIPE_WEBHOOK_SECRET`. Events list: [webhook-flow.md](webhook-flow.md). The load balancer must pass the body through unchanged (no re-encoding) |

## CI

Not configured yet. GitHub Actions only reads workflows from a `.github/` folder at the repository root, which would be a third top-level folder. It will be added in Phase 10 with one job per app (`backend`: format, typecheck, lint, unit + integration tests, Docker build; `frontend`: format, typecheck, lint, build).
