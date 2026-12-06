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
| `LOG_LEVEL`                               | no       | by env                  | `debug` dev, `info` prod, `silent` test       |
| `HEALTH_CHECK_TIMEOUT_MS`                 | no       | `2000`                  |                                               |
| `SHUTDOWN_TIMEOUT_MS`                     | no       | `10000`                 |                                               |

## Layout

```text
src/
  config/        env, constants, logger, MongoDB (db.ts), Redis (redis.ts)
  models/        Mongoose models (from Phase 2)
  services/      business logic
  controllers/   request handlers
  routes/        Express routers
  middlewares/   request id + logging, security + rate limit, errors
  utils/         errors, responses, money, validation schemas
  types/         API types, Express augmentation
  app.ts         createApp(options): builds the Express app, no I/O
  server.ts      connects MongoDB/Redis, starts the server, graceful shutdown
tests/           unit/ and integration/
docker/          MongoDB replica-set bootstrap
docs/            architecture, database, API, security, deployment, progress
```

## Docs

[Architecture](docs/architecture.md) · [Database design](docs/database-design.md) · [API specification](docs/api-specification.md) · [Security](docs/security.md) · [Deployment](docs/deployment.md) · [Progress](docs/implementation-progress.md)
