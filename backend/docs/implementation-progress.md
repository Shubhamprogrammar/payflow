# Implementation progress

## Phase 1: Foundation ✅ (2026-12-05)

### Completed tasks

- npm-workspaces monorepo: `apps/backend`, `apps/frontend`, `packages/{constants,shared-types,validators}`.
- Strict shared TypeScript config (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`, NodeNext ESM); project references for packages.
- Type-aware ESLint (`strictTypeChecked`, class declarations banned in backend), Next.js ESLint config for the web app, Prettier, EditorConfig.
- **Backend foundation** (Express 5, functional DI):
  - Zod-validated, frozen configuration (`loadConfig` is pure).
  - Pino logger with secret redaction; pino-http with minimal serializers, request-id correlation and quiet health probes.
  - Centralized errors: tagged `AppError` factories, uniform error envelope, safe 5xx, body-parser error mapping (400/413/415).
  - `validated()` request validation (typed parsed input, mass-assignment protection).
  - Helmet (strict CSP), CORS allowlist, Redis-backed global rate limiter, JSON-only body policy with size limit.
  - MongoDB via `createConnection` with replica-set guard, `sanitizeFilter`, majority write concern; `TransactionRunner`.
  - Redis client tuned for fail-fast request-path use.
  - Health module (domain/application/presentation): `/api/v1/health/live`, `/api/v1/health/ready` with per-check timeouts and a draining check.
  - Sentry v11 preload (`instrument.ts`) with data collection locked down; `ErrorReporter` port.
  - Graceful shutdown (drain → HTTP → Redis → Mongo, forced exit deadline) and LB-friendly server timeouts.
  - Integer money primitives (`applyBasisPoints` with explicit rounding, `allocateProportionally` conserving totals).
- **Infrastructure**: Docker Compose with MongoDB 8 single-node replica set (auto-initiated by its healthcheck), Redis 7.4 (`noeviction`, AOF), and the API container; multi-stage non-root backend image.
- **Frontend**: Next.js 16 + Tailwind 4 design tokens, TanStack Query provider, typed API client for the envelope, landing page, live `/status` page (server-rendered, then polled client-side).
- **CI**: GitHub Actions running format check, typecheck, lint, unit, integration (with Redis service), build and Docker build.
- **Docs**: README, architecture, database design, API specification, security, deployment, this file.

### Repository restructure (2026-12-05, after review)

At the user's request, the npm-workspaces monorepo was replaced by **two fully independent apps**. The root holds only `backend/`, `frontend/` and `README.md`.

- `apps/backend` → `backend/`, `apps/frontend` → `frontend/`. Each has its own `package.json`, lockfile, tsconfig, ESLint, Prettier, `.gitignore`, `.nvmrc`.
- Shared packages removed. Backend copies: `src/config/constants.ts`, `src/types/api.ts`, `src/utils/schemas.ts`. Frontend: `lib/constants.ts`, `types/api.ts` (API response shapes only).
- Docker Compose, `Dockerfile` (now a simple single-package build), the MongoDB bootstrap script (`docker/mongo/`) and all docs moved into `backend/`.
- GitHub Actions workflow removed: `.github/` must live at the repository root. To be re-added in Phase 10 (or earlier on request).
- Unused frontend dependencies (`react-hook-form`, `@hookform/resolvers`) dropped until forms are built.

### Verification executed (2026-12-05, re-run after the restructure, from each folder)

| Check                                                     | Command                                                        | Result                                                                                     |
| --------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Formatting                                                | `npm run format:check`                                         | ✅ clean                                                                                   |
| Typecheck (backend incl. tests; frontend)                 | `npm run typecheck`                                            | ✅ 0 errors                                                                                |
| Lint                                                      | `npm run lint`                                                 | ✅ 0 problems                                                                              |
| Unit tests                                                | `npm run test:unit`                                            | ✅ 61 / 61 (7 files)                                                                       |
| Integration tests: in-process replica set + Compose Redis | `TEST_REDIS_URL=… npm test`                                    | ✅ 71 / 71 total (9 files)                                                                 |
| Integration tests: Compose MongoDB `rs0` + Redis          | `TEST_MONGODB_URI=… TEST_REDIS_URL=… npm run test:integration` | ✅ 10 / 10                                                                                 |
| Production build                                          | `npm run build`                                                | ✅ API (`backend/`), Next.js (`frontend/`)                                                 |
| Docker image                                              | `docker compose up -d --build backend`                         | ✅ container healthy, `/health/ready` → 200                                                |
| Graceful shutdown                                         | `docker compose stop backend`                                  | ✅ drain → http → redis → mongodb, exit 0                                                  |
| Dev workflow                                              | `npm run dev` (backend) + `npm run start` (frontend)           | ✅ API ready; `/status` renders "Operational"; CORS preflight allowed for `localhost:3000` |

Notable behaviours proven by tests: transaction commit/rollback (including a unique-index violation mid-transaction), 10 concurrent conflicting transactions all applied exactly once, `sanitizeFilter` neutralising `{ $ne: null }`, Redis rate-limit counters shared by two app instances, readiness flipping to 503 when MongoDB disconnects, hung health checks bounded by timeout, unexpected errors hidden from clients and reported once, money allocation conserving totals over 500 randomised cases.

Not verified: a browser-rendered visual review of the frontend (the browser automation extension was not connected). Server-rendered HTML was checked with `curl`.

### Known issues / decisions to revisit

- **ESLint 9.39** is end-of-life upstream, but `eslint-config-next` depends on plugins without ESLint 10 support. Upgrade once they catch up.
- **TypeScript pinned to 6.0.x** until `typescript-eslint` / `eslint-config-next` support ≥ 6.1 / 7.x.
- `sanitizeFilter` requires `mongoose.trusted()` around intentional query operators in repositories (documented in database-design.md).
- Readiness returns the success envelope with HTTP 503 when degraded (documented exception).
- `mongodb-memory-server` downloads a `mongod` binary on first use. Offline machines should use `TEST_MONGODB_URI` with the Compose service.
- Local Compose MongoDB runs without authentication (bound to `127.0.0.1` only). Production uses Atlas with auth/TLS.
- No OpenAPI document yet; generation from Zod schemas is planned with the first feature endpoints (Phase 2).
- The repository is not yet a git repository (`git init` was not run).
- No CI until a root `.github/` folder is allowed (see restructure note).
- Frontend API types (`frontend/types/api.ts`) are a hand-maintained mirror of the API spec.

### Remaining tasks (later phases)

Phases 2–10 as defined in the project brief: authentication & RBAC, marketplace, checkout & orders, Razorpay, payment orchestration & idempotency, webhooks & refunds, ledger, settlements & reconciliation, production hardening.

### Next recommended milestone

**Phase 2: Authentication.** Users/sellers schemas, Argon2id hashing, JWT access + rotating refresh tokens with reuse detection, email verification & password reset (token-hash storage, delivery port with a dev mailer), role and permission middleware, seller onboarding, admin controls, audit log foundation, auth-specific rate limits, and the start of OpenAPI generation.
