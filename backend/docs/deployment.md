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

## Production (Phase 10)

| Component | Where                                        | Notes                                                                                                                              |
| --------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| API       | Render web service from `backend/Dockerfile` | Blueprint: [`backend/render.yaml`](../render.yaml). Runs the background workers too (`RUN_WORKERS=true`)                           |
| Redis     | Render Key Value (in the Blueprint)          | `maxmemoryPolicy: noeviction` (BullMQ), reachable only inside Render                                                               |
| MongoDB   | MongoDB Atlas                                | Must be a replica set (any Atlas cluster is). Region close to Render's (Singapore → Atlas `ap-southeast-1` or Mumbai `ap-south-1`) |
| Web app   | Vercel (`frontend/`)                         | Root directory `frontend`, set `NEXT_PUBLIC_API_URL=https://<api>.onrender.com`                                                    |
| Files     | Cloudinary                                   | Required in production                                                                                                             |
| Email     | Any SMTP provider                            | Required in production                                                                                                             |
| Payments  | Razorpay (Stripe optional)                   | Test keys work for a demo deploy; live keys only with a verified account                                                           |

### First deploy

1. **Atlas:** create a cluster, a database user, and allow Render's outbound IPs (or `0.0.0.0/0` for a demo). Copy the `mongodb+srv://` string, with a database name such as `/payflow`.
   - **Optional, recommended:** give the API a [custom role](security.md#ledger-database-role) that cannot update or delete the ledger collections.
2. **Render:** New → Blueprint → this repository. Set **Blueprint file path** to `backend/render.yaml`. Render asks for every `sync: false` value:
   - `MONGODB_URI`
   - `CORS_ORIGINS` and `FRONTEND_URL` (the Vercel URL, `https://...`)
   - the SMTP, Cloudinary and Razorpay variables
   - optionally Stripe and the webhook secrets
   - `JWT_ACCESS_SECRET` is generated.
3. Before every deploy, Render runs `node dist/scripts/sync-indexes.js` (`preDeployCommand`), which builds the indexes. The API itself starts with `MONGODB_AUTO_INDEX=false`. If the command fails, the deploy stops and the old version keeps serving. (Render offers pre-deploy commands on paid instance types. On the free type, run the same command once from the service's shell after each schema change.)
4. **First super admin:** in the Render shell, run `SUPER_ADMIN_EMAIL=... SUPER_ADMIN_PASSWORD=... node dist/scripts/create-super-admin.js`.
5. **Vercel:** import the repository, root directory `frontend`, set `NEXT_PUBLIC_API_URL`.
6. **Webhooks:** in the Razorpay (and Stripe) dashboards, point them at `https://<api>/api/v1/webhooks/razorpay` and `/stripe`, and copy the secrets into `RAZORPAY_WEBHOOK_SECRET` / `STRIPE_WEBHOOK_SECRET`. Events list: [webhook-flow.md](webhook-flow.md). The proxy must pass the body through unchanged. Render does.

The API refuses to start in production without a correct setup. It needs SMTP, Cloudinary and Razorpay, `TRUST_PROXY` set explicitly (the Blueprint sets `1`), `https` CORS and frontend URLs, and secure cookies. The Blueprint sets `REFRESH_COOKIE_SAME_SITE=none` because the web app and the API are on different sites. Refresh and logout still need the CSRF header.

### Every deploy

```bash
cd backend && npm run check        # format, typecheck, lint, tests, build
cd frontend && npm run check       # format, typecheck, lint, build
git push                           # render and vercel deploy from the branch
```

Then check:

- `GET /api/v1/health/ready` answers 200.
- `GET /api/v1/admin/system-status` (as an admin) shows `status: ok`.
- The Render log has no `Operations check failed` lines.

### Rollback

- **Render:** Deploys → pick the previous deploy → Rollback.
- **Indexes:** the sync script only creates indexes and never drops them, so an older version runs fine on the newer index set.
- **Data:** nothing is migrated destructively. Documents written by a newer version keep fields an older one ignores.

### Scaling

- The API is stateless: sessions live in MongoDB, rate limits and jobs in Redis. Add instances in Render.
- Every instance runs the workers. BullMQ hands each job to one worker; the schedulers are upserted, so they don't multiply; every job is idempotent (see each design doc).
- Load test results and limits: [load-testing.md](load-testing.md).

## Monitoring

Pino JSON logs to stdout (Render keeps them; add a log drain for search and alerts). No external error tracker, by decision.

| Signal                    | How                                                                                                                                                                         |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Instance up / ready       | Render health check on `/api/v1/health/ready` (MongoDB primary, Redis, not shutting down)                                                                                   |
| Errors                    | `level >= 50` (`error`/`fatal`) lines: unhandled errors (with request id), failed jobs, failed shutdown steps                                                               |
| **Money stuck somewhere** | Every 5 minutes each instance runs the operations checks and logs one `warn` line, `msg: "Operations check failed"`, listing the failing checks. **Alert on this message.** |
| Detail                    | `GET /api/v1/admin/system-status` (`system:monitor`, admins): every check with its value, BullMQ queue counts, the last reconciliation run                                  |
| Slow requests             | pino-http logs `responseTime` on every request (health checks excluded)                                                                                                     |

The checks:

- the outbox not booked within 10 minutes, or refused by the ledger
- webhooks waiting over 15 minutes, or dead
- refunds processing over 2 hours, or failed
- payouts initiated over a day ago, or never sent
- open reconciliation items
- no completed reconciliation in 26 hours
- a provider's circuit open
- notification emails that failed every retry, or events that could not be notified
- any queue with failed jobs

## CI

Not set up, by decision. GitHub Actions only reads workflows from a `.github/` folder at the repository root, and the root stays `backend/` + `frontend/` only. Each app has one command that runs what a CI job would: `npm run check`. Run it before pushing. If CI is wanted later: one workflow per app, running `npm ci && npm run check` (backend with a `mongo` and `redis` service and `TEST_REDIS_URL`), plus `docker build` for the backend.
