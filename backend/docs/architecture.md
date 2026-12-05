# Architecture

## Shape of the system

PayFlow is a **modular monolith**. There is one deployable API process with strict module boundaries inside it, plus a separate Next.js frontend. Microservices are deliberately deferred. Payment correctness depends on multi-document ACID transactions (order + payment + ledger journal in one commit), and a single database with one transaction boundary is far simpler to get right than distributed sagas.

```text
            ┌──────────────┐       HTTPS / JSON        ┌───────────────────────────────┐
 Browser ──▶│  Next.js web │ ────────────────────────▶ │  PayFlow API (Express 5)      │
            │  (Vercel)    │   /api/v1/*               │  ┌─────────────────────────┐  │
            └──────────────┘                           │  │ modules/<feature>/      │  │
                                                       │  │  domain / application / │  │
 Razorpay / Stripe ── webhooks (raw body, HMAC) ─────▶ │  │  infrastructure /       │  │
                                                       │  │  presentation           │  │
                                                       │  └─────────────────────────┘  │
                                                       └──────┬──────────────┬─────────┘
                                                              │              │
                                                    ┌─────────▼───┐   ┌──────▼──────┐
                                                    │ MongoDB     │   │ Redis       │
                                                    │ replica set │   │ rate limit, │
                                                    │ (txns)      │   │ BullMQ      │
                                                    └─────────────┘   └─────────────┘
```

## Functional core, imperative shell

- **No class-based services.** Use cases are curried functions: `(dependencies) => (input) => result`. An ESLint rule (`no-restricted-syntax: ClassDeclaration`) enforces this in backend code. Library classes (`Redis`, `RedisStore`) are instantiated only in infrastructure code.
- **Dependency injection through parameters.** Nothing reaches for a global. `createApp(deps)` takes config, logger, error reporter, health checks and rate-limit store. Tests pass fakes, and production wiring happens in exactly one file.
- **Pure business logic.** Calculations such as money, basis points, allocation and readiness derivation are pure functions with exhaustive unit tests.
- **Errors are data.** `createAppError({ code, message })` returns a tagged `Error` (`kind: "AppError"`). There is no inheritance hierarchy, and `isAppError` is a type guard.
- **Immutable values.** Config is deeply frozen and `Money` values are frozen.

### Composition root

`src/server.ts` is the only module that:

1. reads `process.env` (via `loadConfig`, itself a pure function of its input),
2. opens MongoDB and Redis connections,
3. wires real implementations (Sentry reporter, Redis rate-limit store, health probes) into `createApp`,
4. owns process lifecycle (signals, graceful shutdown).

`src/instrument.ts` initialises Sentry and is preloaded with `node --import`, so it runs before any other module loads.

## Module layout

Each feature module under `src/modules/<name>/` follows:

| Layer             | Contains                                                   | May depend on                 |
| ----------------- | ---------------------------------------------------------- | ----------------------------- |
| `domain/`         | Types, business rules, state machines. Pure, no I/O.       | shared packages only          |
| `application/`    | Use cases: orchestration, transactions, ports (interfaces) | `domain`, injected ports      |
| `infrastructure/` | Mongoose models/repositories, provider SDK adapters        | `domain`, external libraries  |
| `presentation/`   | Express routers, request schemas, response mapping         | `application`, `middlewares/` |

Controllers contain no business logic. They validate input (`validated()`), call one use case, and map the result to an HTTP response.

Phase 1 ships the `health` module as the reference implementation of this layering:

- `domain/health.ts`: `HealthCheck` port + pure `deriveReadiness`
- `application/check-health.ts`: `getLiveness`, `getReadiness` (concurrent probes, per-probe timeout)
- `presentation/health.routes.ts`: `/health/live`, `/health/ready`
- `infrastructure/database/mongo.ts`, `infrastructure/redis/redis.ts`: the concrete probes

### Cross-cutting backend directories

| Path                           | Purpose                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------- |
| `config/env.ts`                | Zod-validated, frozen `AppConfig`                                               |
| `infrastructure/database`      | `connectMongo` (replica-set guard), `createTransactionRunner`                   |
| `infrastructure/redis`         | Request-path Redis client, Redis rate-limit store                               |
| `infrastructure/http`          | HTTP server start/stop, graceful shutdown                                       |
| `infrastructure/observability` | Pino logger with redaction, `ErrorReporter` port + Sentry adapter               |
| `middlewares/`                 | Request id, HTTP logging, security headers/CORS, rate limit, validation, errors |
| `utils/`                       | `errors`, `money`, `timeout`, `http-response`                                   |
| `jobs/`, `events/`             | Created with BullMQ workers and outbox events (Phases 4–7)                      |

## HTTP request pipeline

Order matters and is fixed in `src/app.ts`:

1. `requestContext`: accept a safe `X-Request-Id` or mint a UUID, and echo it on the response.
2. `httpLogger`: pino-http, minimal serializers (method, path without query string, status). Health probes are not logged.
3. `helmet`: strict CSP (`default-src 'none'`), HSTS, nosniff, etc.
4. `cors`: explicit origin allowlist, credentials allowed.
5. **Health routes**: not rate-limited, no body parsing.
6. `globalRateLimiter`: per-IP, Redis-backed, fails open on store errors.
7. _(Phase 7)_ **raw-body webhook routes**: before JSON parsing, so HMAC signatures can be verified over the exact bytes.
8. `requireJsonBody` + `express.json({ limit })`: 415 for non-JSON bodies, 413 over the limit.
9. _(Phase 2+)_ feature routers under `/api/v1`.
10. `notFoundHandler` → `errorHandler`: single place that shapes error responses.

Express 5 forwards rejected promises from async handlers to the error handler, so handlers need no try/catch.

## Repository layout: two independent apps

The repository root contains only `backend/` and `frontend/`. Each has its own `package.json`, lockfile, `node_modules`, TypeScript, ESLint and Prettier config, and is installed, run, tested and deployed from its own folder. **Nothing is shared at build time.**

The contract between them is the HTTP API documented in [api-specification.md](api-specification.md). The frontend keeps its own copy of the response shapes it consumes (`frontend/types/api.ts`). When an API response changes, update the spec and that file together.

## Architectural decisions and deviations from the initial brief

| Decision                                                  | Reason                                                                                                                                                                                       |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript **6.0**, not 7.x                               | `typescript-eslint` and `eslint-config-next` support `<6.1` only.                                                                                                                            |
| ESLint **9.39**, not 10                                   | `eslint-plugin-react` / `eslint-plugin-import` (used by `eslint-config-next`) do not support ESLint 10 yet. ESLint 9 is end-of-life upstream: upgrade when the plugins catch up.             |
| ioredis **5.x**                                           | BullMQ 6 depends on ioredis 5; one major version avoids two incompatible clients.                                                                                                            |
| Compose host ports 27018 / 6380                           | Avoid collisions with locally installed MongoDB/Redis on default ports.                                                                                                                      |
| `mongoose.createConnection` instead of `mongoose.connect` | No module-level singleton; the composition root owns the connection and models are registered on it explicitly.                                                                              |
| `sanitizeFilter: true` on the connection                  | Defence-in-depth against query-selector injection. Consequence: repositories must wrap operator objects they build in `mongoose.trusted(...)`. See [database-design.md](database-design.md). |
| Two standalone apps, no shared packages                   | Keeps each app simple to install, run and deploy (Vercel for the web app, a container for the API). The cost is a small hand-maintained copy of API response types in the frontend.          |
