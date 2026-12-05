# PayFlow API

Express 5 + TypeScript modular monolith with a functional core. It uses MongoDB (replica set, for transactions) and Redis.

## Run

```bash
npm install
npm run infra:up              # MongoDB rs0 on 127.0.0.1:27018, Redis on 127.0.0.1:6380
cp .env.example .env
npm run dev                   # http://localhost:4000/api/v1/health/ready
```

Run the API itself in Docker as well: `docker compose up -d --build`.

## Commands

| Command                    | What it does                                                    |
| -------------------------- | --------------------------------------------------------------- |
| `npm run dev`              | Start with `tsx watch`, loading `.env`                          |
| `npm run build` / `start`  | Compile to `dist/` / run the compiled server                    |
| `npm run typecheck`        | Strict TypeScript (source + tests)                              |
| `npm run lint`             | Type-aware ESLint                                               |
| `npm run format`           | Prettier                                                        |
| `npm test`                 | Unit + integration tests                                        |
| `npm run test:unit`        | Fast tests, no infrastructure needed                            |
| `npm run test:integration` | Real MongoDB replica set (+ Redis when `TEST_REDIS_URL` is set) |
| `npm run infra:up / down`  | Start / stop MongoDB and Redis containers                       |

Integration tests start an in-process replica set (`mongodb-memory-server`, which downloads `mongod` on first run). To use the Compose services instead:

```bash
TEST_MONGODB_URI="mongodb://127.0.0.1:27018/?directConnection=true" \
TEST_REDIS_URL="redis://127.0.0.1:6380" \
npm run test:integration
```

## Environment

See [.env.example](.env.example). Every variable is validated at startup.

| Variable                                  | Required | Default                 | Notes                                         |
| ----------------------------------------- | -------- | ----------------------- | --------------------------------------------- |
| `MONGODB_URI`                             | yes      | –                       | Must point at a **replica set**               |
| `REDIS_URL`                               | yes      | –                       |                                               |
| `NODE_ENV`                                | no       | `development`           | `development` \| `test` \| `production`       |
| `PORT` / `HOST`                           | no       | `4000` / `0.0.0.0`      |                                               |
| `CORS_ORIGINS`                            | no       | `http://localhost:3000` | Comma-separated bare origins; `*` is rejected |
| `TRUST_PROXY`                             | no       | `0`                     | Proxy hops to trust for client IP             |
| `REQUEST_BODY_LIMIT`                      | no       | `100kb`                 |                                               |
| `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX` | no       | `60000` / `300`         | Per-IP global limit                           |
| `MONGODB_AUTO_INDEX`                      | no       | `true` outside prod     |                                               |
| `SENTRY_DSN`                              | no       | –                       | Error tracking disabled when empty            |
| `LOG_LEVEL`                               | no       | by env                  | `debug` dev, `info` prod, `silent` test       |
| `HEALTH_CHECK_TIMEOUT_MS`                 | no       | `2000`                  |                                               |
| `SHUTDOWN_TIMEOUT_MS`                     | no       | `10000`                 |                                               |

## Layout

```text
src/
  config/          env validation, constants
  modules/<name>/  domain / application / infrastructure / presentation
  infrastructure/  MongoDB, Redis, HTTP lifecycle, logging, Sentry
  middlewares/     request id, logging, security, rate limit, validation, errors
  utils/           errors, money, schemas, timeout, responses
  types/           API types, Express augmentation
  app.ts           createApp(dependencies): no I/O
  server.ts        composition root: config, connections, shutdown
  instrument.ts    Sentry preload
tests/             unit/ and integration/
docker/            MongoDB replica-set bootstrap
docs/              architecture, database, API, security, deployment, progress
```

## Docs

[Architecture](docs/architecture.md) · [Database design](docs/database-design.md) · [API specification](docs/api-specification.md) · [Security](docs/security.md) · [Deployment](docs/deployment.md) · [Progress](docs/implementation-progress.md)
