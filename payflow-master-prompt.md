# MASTER DEVELOPMENT PROMPT — PAYFLOW

You are acting as a Senior Backend Engineer, Software Architect and Full-Stack Developer.

Your task is to continue building **PayFlow**, an advanced, production-oriented hybrid marketplace and payment orchestration platform.

Do not build a basic CRUD application. Build a properly engineered application with a strong focus on payment engineering, financial correctness, reliability, security, scalability and maintainability.

You are responsible for writing the actual application code, configuring infrastructure, implementing business logic, writing tests and maintaining technical documentation.

> **CURRENT STATUS: PHASE 1 (FOUNDATION) IS COMPLETE.**
> The repository already exists with a working backend and frontend. Do not re-create or re-scaffold it.
> Start with **PHASE 2 — AUTHENTICATION**, following the existing code structure described in sections 3 and 4 exactly.

---

# 1. PROJECT OVERVIEW

## Project Name
PayFlow

## Project Description

PayFlow is a hybrid multi-vendor marketplace and payment orchestration platform.

It allows customers to purchase:

1. Physical products.
2. Digital products.
3. Services and appointments.

Multiple sellers can register, create stores, publish products, manage orders, receive earnings and track settlements.

The platform provides an integrated payment infrastructure supporting:

- Razorpay payment integration.
- Stripe payment adapter.
- Payment gateway selection.
- Payment creation and verification.
- Idempotency.
- Webhook processing.
- Payment retries.
- Full and partial refunds.
- Platform commissions.
- Double-entry financial ledger.
- Seller earnings.
- Seller settlements.
- Payment reconciliation.
- Transaction analytics.

The project must demonstrate advanced backend engineering concepts through actual implementation.

# 2. TECHNOLOGY STACK

These are already installed and configured in Phase 1. Reuse them; do not swap them out.

## Frontend (`frontend/`)
- Next.js with App Router.
- React.
- TypeScript.
- Tailwind CSS.
- Responsive dashboard interfaces.
- React Hook Form (install when the first form is built).
- Zod.
- TanStack Query where appropriate.

## Backend (`backend/`)
- Node.js.
- Express 5.
- TypeScript (strict).
- Plain functions, no classes (enforced by ESLint).
- REST API architecture.
- Zod validation.
- Mongoose (global `mongoose.connect` connection).

## Database and Infrastructure
- MongoDB (single-node replica set locally, for transactions).
- MongoDB transactions.
- Redis.
- BullMQ (add when background jobs are introduced).
- Docker.
- Docker Compose (`backend/docker-compose.yml`).

## Payment Providers
- Razorpay as the primary payment provider.
- Stripe as an additional provider adapter.

## Authentication and Security
- JWT access and refresh tokens.
- Secure password hashing using Argon2 or bcrypt.
- Role-based access control.
- Permission-based authorization.
- Rate limiting (already in place, Redis-backed).
- Helmet (already in place).
- CORS configuration (already in place).
- Input validation.

## Testing
- Vitest.
- Supertest.
- MongoDB replica-set integration tests (`mongodb-memory-server` or the Compose MongoDB).
- Mock external payment provider responses.

## Logging and Monitoring
- Pino (with redaction of secrets).
- Structured error handling.
- **Sentry has been removed on purpose. Do not add it back unless I ask.**

## Deployment
- Vercel for frontend.
- Docker-based backend deployment.
- AWS or Render for backend hosting.
- GitHub Actions for CI/CD (Phase 10; ask me before adding a `.github/` folder at the repository root).

Use stable, mutually compatible package versions and verify package documentation before implementing integrations.

# 3. ARCHITECTURE AND CODE STYLE (FOLLOW THE EXISTING STRUCTURE)

The backend is a **single Express application (monolith)** with a **flat MVC-style folder structure**. Do not introduce microservices, and do **not** reintroduce `modules/<name>/domain|application|infrastructure|presentation` layering, an `infrastructure/` folder, ports/adapters for internal code, or curried dependency-injection services.

## Request flow

```text
routes  →  controllers  →  services  →  models
          (middlewares and utils are shared helpers)
```

- **routes/**: Express routers. Map URLs to controller functions and apply middlewares (auth, roles). One file per feature: `auth.routes.ts`.
- **controllers/**: read the request, validate it with `validateRequest()`, call a service, send the response with `sendSuccess()`. **No business logic in controllers.** One file per feature: `auth.controller.ts`.
- **services/**: all business logic. Plain exported `async` functions. One file per feature: `auth.service.ts`.
- **models/**: Mongoose schemas and models, registered on the global `mongoose`. One file per collection: `user.model.ts`.
- **middlewares/**: Express middlewares. Name files `<name>.middleware.ts` (for example `auth.middleware.ts`).
- **config/**: env, constants, logger, MongoDB (`db.ts`), Redis (`redis.ts`).
- **utils/**: small shared helpers (errors, responses, money, validation).

New features are mounted in `app.ts` under `API_PREFIX` (`/api/v1`), at the marked spot after `express.json()` and before the 404/error handlers.

## Code style rules

1. Write code that a junior developer could have written and can easily follow: simple, direct and readable.
2. **If small pieces can live in the same file, put them in the same file.** Do not create a new file for every tiny helper or type.
3. Plain functions only, no classes (ESLint rule `no-restricted-syntax: ClassDeclaration`).
4. Avoid unnecessary abstractions: no DI containers, no repository interfaces for our own models, no deep generics, no `readonly` on everything.
5. Comments: short, plain, lowercase sentences that explain *why*, for example `// stop here if the stock is already reserved`. No long JSDoc essays.
6. Keep **business calculations pure** (money, commissions, ledger balancing) and unit-test them, like `utils/money.ts`.
7. Abstractions are allowed **only where the spec truly needs them**, for example the `PaymentProvider` interface for Razorpay/Stripe adapters (section 9).
8. TypeScript strict, no `any`. Must pass `npm run typecheck`, `npm run lint`, `npm run format:check` and the tests.

## Reuse these existing helpers (do not re-create them)

| Need                         | Use                                                                        |
| ---------------------------- | -------------------------------------------------------------------------- |
| Throw an HTTP error          | `createAppError(code, message)`, `badRequest`, `unauthorized`, `forbidden`, `notFound`, `conflict` from `utils/errors.ts` |
| Success response             | `sendSuccess(res, status, data, meta?)` from `utils/response.ts`           |
| Validate body/query/params   | `validateRequest(req, { body, query, params })` from `utils/validation.ts` |
| Common Zod schemas           | `objectIdSchema`, `moneySchema`, `amountPaiseSchema`, `basisPointsSchema`, `paginationQuerySchema`, `idempotencyKeySchema`, `userRoleSchema` in `utils/validation.ts` |
| MongoDB transaction          | `runInTransaction(async (session) => { ... })` from `config/db.ts`         |
| Money math                   | `createMoney`, `addMoney`, `applyBasisPoints`, `allocateProportionally`, ... in `utils/money.ts` |
| Constants / roles / headers  | `config/constants.ts`                                                      |
| New env variables            | add to the Zod schema and the returned object in `config/env.ts`, and to `.env.example` |
| Logging                      | the Pino `logger` created in `server.ts` (pass it where needed)            |

Errors thrown in async handlers reach the central error handler automatically (Express 5). Do not wrap controllers in try/catch.

## Example of the expected style

```typescript
// services/auth.service.ts
import { User } from "../models/user.model.js";
import { conflict } from "../utils/errors.js";

export const registerUser = async (input: RegisterInput) => {
  // emails are unique, tell the user instead of crashing on the index
  const existing = await User.findOne({ email: input.email });
  if (existing) throw conflict("Email is already registered");

  const passwordHash = await hashPassword(input.password);
  const user = await User.create({ ...input, passwordHash });
  return toPublicUser(user);
};
```

```typescript
// controllers/auth.controller.ts
export const register = async (req: Request, res: Response) => {
  const { body } = validateRequest(req, { body: registerSchema });
  const user = await registerUser(body);
  sendSuccess(res, 201, user);
};
```

# 4. REPOSITORY STRUCTURE (ALREADY CREATED, KEEP IT)

The repository is **two fully independent apps**, not a monorepo. **No npm workspaces, no `packages/`, no shared code.** The root contains only `backend/`, `frontend/` and `README.md`. Each app has its own `package.json`, lockfile, tsconfig, ESLint, Prettier, `.env.example` and README, and is installed, run, tested and deployed from its own folder.

```text
payflow/
├── README.md
│
├── backend/
│   ├── src/
│   │   ├── config/        constants.ts, env.ts, logger.ts, db.ts, redis.ts
│   │   ├── models/        <name>.model.ts           (from Phase 2)
│   │   ├── services/      <name>.service.ts
│   │   ├── controllers/   <name>.controller.ts
│   │   ├── routes/        <name>.routes.ts
│   │   ├── middlewares/   error, request, security (+ auth from Phase 2)
│   │   ├── utils/         errors.ts, response.ts, money.ts, validation.ts
│   │   ├── types/         api.ts, express.d.ts
│   │   ├── app.ts         builds the Express app (no I/O, used by tests)
│   │   └── server.ts      connects MongoDB/Redis, starts server, graceful shutdown
│   ├── tests/
│   │   ├── helpers/       test-app.ts (buildTestApp, testConfig, silentLogger)
│   │   ├── unit/
│   │   └── integration/   (real replica set via mongodb-memory-server)
│   ├── docker/mongo/      replica-set bootstrap script
│   ├── docs/              all project documentation
│   ├── docker-compose.yml
│   ├── Dockerfile
│   └── package.json
│
└── frontend/
    ├── app/
    ├── components/
    ├── hooks/
    ├── services/
    ├── lib/
    ├── types/             hand-maintained copy of API response shapes
    └── package.json
```

Add folders only when a phase needs them, and keep them flat:

- `backend/src/jobs/`: BullMQ queues and workers (`webhook.job.ts`, `settlement.job.ts`, ...).
- `backend/src/services/providers/`: payment provider adapters (`razorpay.provider.ts`, `stripe.provider.ts`) implementing the `PaymentProvider` interface.

The frontend never imports backend code. When an API response changes, update `backend/docs/api-specification.md` and `frontend/types/api.ts` together.

# 5. USER ROLES

Implement four roles (already defined as `USER_ROLES` in `backend/src/config/constants.ts`):

```typescript
type UserRole =
  | "CUSTOMER"
  | "SELLER"
  | "ADMIN"
  | "SUPER_ADMIN";
```

## Customer
- Register and login.
- Browse marketplace.
- Purchase products.
- Book services.
- Purchase digital products.
- Manage cart.
- Checkout.
- Make payments.
- View order history.
- Track refunds.
- Access digital purchases.
- Manage bookings.

## Seller
- Register as seller.
- Create and manage stores.
- Complete seller verification.
- Create physical products.
- Create digital products.
- Create services.
- Manage inventory.
- Manage orders.
- Manage bookings.
- View earnings.
- View commissions.
- View settlement history.

## Admin
- Manage users.
- Approve sellers.
- Manage products.
- Configure commission rules.
- Monitor payments.
- Manage refunds.
- Monitor webhooks.
- Manage settlements.
- View financial reports.
- Manage payment providers.
- Configure gateway routing.

## Super Admin
- Full administrative permissions.
- Configure system settings.
- Manage administrators.
- Manage provider configurations.
- Access audit logs.

Never rely only on frontend role checks. Enforce authorization on the backend.

# 6. CORE FEATURES TO IMPLEMENT

Implement the following features. Each one is a set of `model / service / controller / routes` files in the flat structure (not a separate module folder).

1. Authentication
2. User Management
3. Seller Management
4. Store Management
5. Product Catalogue
6. Inventory Management
7. Digital Product Management
8. Service and Booking Management
9. Cart
10. Checkout
11. Order Management
12. Payment Orchestration
13. Payment Provider Adapters
14. Payment Attempts
15. Idempotency Management
16. Webhook Processing
17. Refund Management
18. Commission Engine
19. Financial Ledger
20. Seller Balance Management
21. Settlement Management
22. Payment Reconciliation
23. Notification System
24. Analytics
25. Audit Logging

Keep the dependencies between services clear: a service may import other services and models, and controllers only import services.

# 7. DATABASE DESIGN

Use MongoDB and Mongoose. Models live in `backend/src/models/<name>.model.ts`.

Create properly validated schemas, indexes and relationships.

Required collections:

- users
- sellers
- stores
- products
- carts
- checkouts
- orders
- bookings
- inventoryReservations
- entitlements
- payments
- paymentAttempts
- idempotencyRecords
- webhookEvents
- refunds
- ledgerAccounts
- ledgerJournals
- ledgerEntries
- commissionRules
- sellerBalances
- settlements
- transfers
- reconciliationRuns
- reconciliationItems
- paymentProviderConfigs
- outboxEvents
- notifications
- auditLogs

## Database requirements

1. Use ObjectId references where appropriate.
2. Add timestamps.
3. Define indexes for frequent queries.
4. Use unique indexes to prevent duplicate financial operations.
5. Use transactions (`runInTransaction`) for related database mutations.
6. Implement conditional atomic updates for inventory.
7. Maintain immutable order snapshots.
8. Maintain immutable posted ledger entries.
9. Use integer paise for monetary amounts.
10. Never use floating-point arithmetic for financial calculations (use `utils/money.ts`).
11. `sanitizeFilter` is enabled globally: wrap query operators you build yourself in `mongoose.trusted(...)`.

Example (already in `backend/src/types/api.ts`):

```typescript
interface Money {
  amountPaise: number;
  currency: CurrencyCode;
}
```

Store commission rates using basis points.

1000 basis points = 10%.

Use MongoDB transactions through a replica-set configuration.

Do not make external payment API calls inside MongoDB transactions.

# 8. MARKETPLACE FUNCTIONALITY

## Physical Products
- Product catalogue.
- Product variants.
- SKU.
- Inventory.
- Stock reservation.
- Shipping information.
- Fulfilment tracking.
- Delivery confirmation.

## Digital Products
- File uploads.
- Secure storage.
- Signed download links.
- Purchase entitlements.
- Download limits.
- Expiration.
- Access revocation where refunds require it.

## Services
- Service listings.
- Availability calendar.
- Booking slots.
- Booking reservations.
- Booking confirmation.
- Cancellation.
- Rescheduling.
- Completion status.

## Checkout

One checkout can contain products from multiple sellers.

The backend must:

1. Validate all items.
2. Fetch current prices from the database.
3. Calculate discounts and taxes.
4. Calculate shipping charges.
5. Calculate commissions.
6. Reserve inventory.
7. Reserve booking slots.
8. Create a checkout session.
9. Generate seller-specific orders.
10. Maintain one consolidated customer checkout.

Never trust prices sent by the frontend.

# 9. PAYMENT ORCHESTRATION ENGINE

This is the highest-priority engineering module.

Build a provider-independent payment orchestration system. This is the one place where an interface/adapter abstraction is required.

Do not tightly couple business logic with Razorpay SDK methods.

## Payment Provider Interface

Implement a common interface (in `backend/src/services/providers/`):

```typescript
interface PaymentProvider {
  createOrder(
    input: CreateProviderOrderInput
  ): Promise<ProviderOrder>;

  fetchPayment(
    paymentId: string
  ): Promise<ProviderPayment>;

  verifyPayment(
    input: VerifyPaymentInput
  ): Promise<boolean>;

  createRefund(
    input: CreateRefundInput
  ): Promise<ProviderRefund>;

  fetchRefund(
    refundId: string
  ): Promise<ProviderRefund>;
}
```

Implement each provider as a plain object or a function that returns one (no classes):

- Razorpay adapter (`razorpay.provider.ts`).
- Stripe adapter (`stripe.provider.ts`).

Normalize provider-specific responses into common application types.

Keep provider-specific signatures, webhook formats and error handling inside their respective adapters.

## Gateway selection

Implement configurable routing based on:

- Currency.
- Country.
- Payment method.
- Provider availability.
- Provider health.
- Routing priority.
- Merchant configuration.
- Supported capabilities.

Do not perform unsafe automatic gateway fallback.

A provider timeout may represent an uncertain payment outcome.

Before creating another payment attempt, reconcile the existing attempt or establish that it cannot result in a successful charge.

Prevent duplicate customer charges across provider attempts.

For the initial implementation, Razorpay is the primary live integration. Stripe should have a complete adapter structure and sandbox integration where credentials and account capabilities are available.

Do not simulate a successful external payment in production code.

# 10. PAYMENT LIFECYCLE

Implement a controlled payment state machine.

```typescript
type PaymentStatus =
  | "CREATED"
  | "PENDING"
  | "AUTHORIZED"
  | "CAPTURED"
  | "FAILED"
  | "CANCELLED"
  | "PARTIALLY_REFUNDED"
  | "REFUNDED";
```

Implement validated state transitions.

Do not allow arbitrary status updates.

Handle:

- Payment creation.
- Provider order creation.
- Checkout initialization.
- Signature verification.
- Payment confirmation.
- Payment capture.
- Payment failure.
- Payment timeout.
- Payment retries.
- Payment status reconciliation.

Only verified payment success should trigger paid-order fulfilment.

# 11. IDEMPOTENCY

Implement robust idempotency for:

- Payment creation.
- Refund creation.
- Settlement execution.
- Webhook event processing.
- Ledger posting.

Use:

- Idempotency-Key request header (`HEADERS.IDEMPOTENCY_KEY`, validated with `idempotencyKeySchema`).
- Request payload hashing.
- Unique database indexes.
- Atomic key reservation.
- Stored operation states.
- Stored response results.
- Request conflict detection (`IDEMPOTENCY_CONFLICT` error code already exists).
- Defined key retention policies.

Same key + same request must not execute the business operation twice.

Same key + different request must return a conflict error.

Handle concurrent requests correctly.

Do not rely on an in-memory Map.

# 12. WEBHOOK PROCESSING

Implement:

- Razorpay webhook endpoint.
- Stripe webhook endpoint.
- Raw-body signature verification (mount webhook routes in `app.ts` at the marked spot **before** `express.json()`).
- Durable webhook event persistence.
- Provider event ID deduplication.
- Asynchronous processing through BullMQ.
- Retry mechanism.
- Dead-letter handling.
- Event processing status.
- Out-of-order event handling.
- Replay mechanism.
- Audit logging.

Use a transactional inbox/outbox approach where appropriate.

Persist webhook events before acknowledging them.

Never trust frontend payment success as the final source of truth.

# 13. REFUND ENGINE

Implement:

- Full refunds.
- Partial refunds.
- Multiple partial refunds.
- Refund reason.
- Refund approval workflow.
- Refund status tracking.
- Provider refund creation.
- Refund webhooks.
- Refund retries.
- Commission reversal.
- Seller earning adjustments.
- Ledger reversal entries.

Prevent refunds exceeding the captured refundable amount.

Handle concurrent refund requests safely.

# 14. FINANCIAL LEDGER

Implement a double-entry ledger.

Required account types:

- ASSET
- LIABILITY
- REVENUE
- EXPENSE

Maintain accounts for:

- Payment clearing.
- Gateway clearing.
- Seller payable.
- Platform commission revenue.
- Refund liabilities.
- Gateway fees.
- Tax liabilities.
- Settlement clearing.

Rules:

1. Every journal must balance.
2. Total debits must equal total credits.
3. Posted entries cannot be modified or deleted.
4. Corrections must use reversal entries.
5. Duplicate journals must be prevented.
6. Every journal must have a source reference.
7. All ledger posting must be transaction-safe.

Create a financial calculation module with unit tests (pure functions, like `utils/money.ts`).

Do not treat sellerBalances as the financial source of truth.

The ledger is authoritative. Seller balances are derived projections.

# 15. SELLER SETTLEMENTS

Implement:

- Available earnings.
- Pending earnings.
- Held earnings.
- Settlement batches.
- Minimum payout thresholds.
- Settlement schedules.
- Settlement status.
- Transfer records.
- Transfer failure handling.
- Settlement history.
- Settlement reconciliation.

Initially implement an internal settlement simulator.

Then implement the Razorpay Route adapter for linked accounts and transfers, subject to provider eligibility.

Never claim a seller has received money merely because an internal settlement record was created.

Distinguish:

- Internal settlement calculated.
- Provider transfer initiated.
- Provider transfer processed.
- Actual settlement confirmed.

# 16. RECONCILIATION

Build a reconciliation engine.

It must compare:

- Internal payment records.
- Provider payment records.
- Internal refunds.
- Provider refunds.
- Internal transfers.
- Provider settlement records.

Identify:

- Missing transactions.
- Duplicate transactions.
- Amount mismatches.
- Status mismatches.
- Delayed transactions.
- Unmatched refunds.
- Unmatched transfers.

Generate reconciliation reports.

Support manual investigation and safe reprocessing.

# 17. FRONTEND REQUIREMENTS

Keep the existing `frontend/` structure (`app/`, `components/`, `hooks/`, `services/`, `lib/`, `types/`) and its existing design tokens, API client (`lib/api-client.ts`) and TanStack Query provider.

Create a polished, modern and responsive interface.

Use a professional fintech/SaaS design language.

Avoid generic templates and excessive decorative components.

Build:

## Public Marketplace
- Landing page.
- Product catalogue.
- Product details.
- Service listings.
- Digital products.
- Search and filtering.
- Shopping cart.
- Checkout.

## Customer Dashboard
- Overview.
- Orders.
- Payments.
- Refunds.
- Digital purchases.
- Bookings.
- Profile.

## Seller Dashboard
- Overview.
- Store management.
- Products.
- Inventory.
- Orders.
- Bookings.
- Earnings.
- Commissions.
- Settlements.
- Analytics.

## Admin Dashboard
- Overview.
- Users.
- Sellers.
- Products.
- Orders.
- Transactions.
- Payments.
- Payment attempts.
- Refunds.
- Webhooks.
- Payment providers.
- Routing rules.
- Ledger.
- Settlements.
- Reconciliation.
- Audit logs.
- System settings.

Build reusable components and role-specific navigation.

Use server components for suitable data-driven pages and client components for interactive UI.

All frontend data must come from the backend APIs.

Never implement financial business logic only in the frontend.

Apply the same code style as the backend: simple, readable code, short plain comments, no unnecessary files.

# 18. API DESIGN

Use:

/api/v1

Create REST APIs for all features.

Maintain:

- Consistent response formats (`{ success: true, data, meta? }` / `{ success: false, error: { code, message, requestId, details? } }`).
- Standard HTTP status codes.
- Pagination (`paginationQuerySchema`).
- Filtering.
- Sorting.
- Request validation (`validateRequest`).
- Authorization.
- Centralized error handling (`middlewares/error.middleware.ts`).
- OpenAPI documentation.

Use the following endpoint groups:

- /auth
- /users
- /sellers
- /stores
- /products
- /cart
- /checkout
- /orders
- /payments
- /payment-providers
- /payment-routing
- /refunds
- /webhooks
- /ledger
- /commissions
- /settlements
- /reconciliation
- /bookings
- /entitlements
- /notifications
- /admin
- /analytics

Document every endpoint, including request and response schemas, in `backend/docs/api-specification.md`.

# 19. BACKGROUND JOBS

Use BullMQ and Redis. Put queues and workers in `backend/src/jobs/<name>.job.ts`.

BullMQ needs its own Redis connections with `maxRetriesPerRequest: null`. Do not reuse the fail-fast request-path client from `config/redis.ts`.

Implement background jobs for:

- Webhook processing.
- Payment status reconciliation.
- Refund status reconciliation.
- Settlement execution.
- Settlement verification.
- Inventory reservation expiry.
- Booking reservation expiry.
- Digital entitlement generation.
- Notifications.
- Reconciliation runs.
- Failed event retries.

Every job must be designed for retries and duplicate execution.

Use exponential backoff where appropriate.

Implement dead-letter handling for repeatedly failing jobs.

# 20. SECURITY REQUIREMENTS

Security is mandatory.

Already in place from Phase 1 (keep them): Helmet, CORS allowlist, Redis rate limiting, JSON-only bodies with a size limit, request ids, safe error responses, log redaction, `sanitizeFilter`, Zod-validated config.

Implement:

- Password hashing.
- Secure session/token management.
- Role-based permissions.
- Input validation.
- Secure file uploads.
- Signed download links.
- Webhook signature verification.
- Secrets through environment variables.
- Audit logs.
- Ownership checks.
- Protection against mass assignment (use the values returned by `validateRequest`, never raw `req.body`).
- Payment amount verification.

Never:

- Expose provider secret keys.
- Trust frontend payment amounts.
- Trust frontend payment success.
- Log sensitive payment credentials.
- Allow sellers to access other sellers' data.
- Modify posted ledger entries.
- Mark a payment successful without verification.
- Assume a provider timeout means payment failure.

# 21. TESTING REQUIREMENTS

Write unit tests for business logic (`backend/tests/unit/`).

Write integration tests for API and database behavior (`backend/tests/integration/`). Build test apps with `buildTestApp()` from `tests/helpers/test-app.ts`.

Write payment tests for:

1. Successful payment.
2. Failed payment.
3. Duplicate payment request.
4. Concurrent requests using the same idempotency key.
5. Same key with different request payload.
6. Duplicate webhook event.
7. Out-of-order webhook events.
8. Payment timeout.
9. Backend crash after provider success.
10. Refund retry.
11. Concurrent partial refund requests.
12. Duplicate settlement execution.
13. Ledger imbalance.
14. Inventory overselling.
15. Unauthorized seller access.
16. Gateway fallback after uncertain payment outcome.

Use provider mocks for deterministic automated tests.

Create sandbox integration tests separately.

Do not claim tests pass without running them.

# 22. DEVELOPMENT PHASES

Implement PayFlow in the following sequence.

## PHASE 1 — FOUNDATION ✅ COMPLETE

Already done. Do not redo it:

- Two independent apps (`backend/`, `frontend/`) instead of a monorepo.
- Next.js setup (landing page, live `/status` page).
- Express 5 + TypeScript setup with the flat MVC structure from section 3.
- MongoDB replica-set configuration (Docker Compose, host port 27018) and `runInTransaction`.
- Redis connection (Docker Compose, host port 6380) and Redis-backed rate limiting.
- Docker Compose and Dockerfile.
- Zod config validation and request validation.
- Pino logging with redaction.
- Centralized errors and response envelope.
- Health checks: `GET /api/v1/health/live`, `GET /api/v1/health/ready`.
- Graceful shutdown.
- Integer money utilities.
- Testing infrastructure (Vitest, Supertest, mongodb-memory-server): unit and integration tests passing.
- Initial documentation in `backend/docs/`.
- Sentry removed on purpose.

## PHASE 2 — AUTHENTICATION ⬅ START HERE

- Registration.
- Login.
- Refresh tokens.
- Logout.
- Password reset.
- Email verification.
- Roles.
- Permissions.
- Seller onboarding.
- Admin controls.

Deliverable: Secure authentication system.

## PHASE 3 — MARKETPLACE

- Stores.
- Physical products.
- Digital products.
- Services.
- Inventory.
- Availability.
- Search.
- Cart.

Deliverable: Working hybrid marketplace.

## PHASE 4 — CHECKOUT AND ORDERS

- Checkout preview.
- Price calculation.
- Commission calculation.
- Inventory reservations.
- Booking reservations.
- Consolidated checkout.
- Seller-specific orders.

Deliverable: Complete checkout workflow.

## PHASE 5 — RAZORPAY

- Razorpay adapter.
- Order creation.
- Checkout integration.
- Payment verification.
- Payment state machine.
- Payment attempts.
- Payment records.

Deliverable: Working Razorpay test payments.

## PHASE 6 — PAYMENT ORCHESTRATION

- Provider interface.
- Stripe adapter.
- Gateway selection.
- Idempotency.
- Payment retries.
- Provider health.
- Failure recovery.

Deliverable: Provider-independent payment infrastructure.

## PHASE 7 — WEBHOOKS AND REFUNDS

- Webhook ingestion.
- Signature verification.
- Event deduplication.
- Background processing.
- Full refunds.
- Partial refunds.
- Failure recovery.

Deliverable: Reliable payment lifecycle.

## PHASE 8 — FINANCIAL ENGINE

- Double-entry ledger.
- Commission engine.
- Seller earnings.
- Refund reversals.
- Financial audit trail.

Deliverable: Financial accounting engine.

## PHASE 9 — SETTLEMENTS

- Settlement batches.
- Internal simulator.
- Razorpay Route adapter.
- Transfer tracking.
- Reconciliation.
- Admin operations.

Deliverable: Seller settlement infrastructure.

## PHASE 10 — PRODUCTION HARDENING

- Complete tests.
- Load testing.
- Security review.
- Docker production configuration.
- CI/CD (ask before adding a root `.github/` folder).
- Monitoring (Pino-based; ask before adding any external error tracker).
- Deployment.
- Documentation.

Deliverable: Deployable project.

# 23. IMPORTANT IMPLEMENTATION RULES

Follow these rules throughout development.

1. Never generate the entire application as one giant code dump.
2. Implement one phase at a time.
3. Before coding, inspect the existing repository.
4. Never overwrite existing work without understanding it.
5. Create a detailed implementation plan before modifying files.
6. Implement actual working functionality, not placeholder methods.
7. Do not leave TODOs for core business functionality.
8. Do not create fake payment success responses.
9. Do not skip database indexes.
10. Do not skip error handling.
11. Do not skip tests.
12. Do not skip documentation.
13. Use environment variables for secrets.
14. Keep frontend and backend responsibilities separate.
15. Avoid unnecessary abstractions.
16. Use TypeScript strictly. Avoid `any`.
17. Maintain consistent naming conventions (`<name>.model.ts`, `<name>.service.ts`, `<name>.controller.ts`, `<name>.routes.ts`, `<name>.middleware.ts`).
18. Validate all external inputs.
19. Handle concurrency explicitly.
20. Ensure financial operations are retry-safe.
21. **Follow the existing flat code structure and simple code style (sections 3 and 4). Do not restructure the project or reintroduce layered modules, a monorepo, shared packages or Sentry.**
22. Do not create unnecessary files. If code can sensibly live in an existing file, put it there.

If a provider feature requires account approval, credentials or unsupported functionality, clearly document the dependency and implement an honest sandbox or simulator where appropriate.

Do not invent provider API capabilities.

# 24. DOCUMENTATION REQUIREMENTS

All documentation lives in `backend/docs/` (plus each app's `README.md` and the root `README.md`).

Maintain these documents:

- README.md
- backend/docs/architecture.md
- backend/docs/database-design.md
- backend/docs/api-specification.md
- backend/docs/payment-lifecycle.md
- backend/docs/payment-orchestration.md
- backend/docs/idempotency.md
- backend/docs/webhook-flow.md
- backend/docs/refund-engine.md
- backend/docs/ledger-design.md
- backend/docs/settlement-engine.md
- backend/docs/reconciliation.md
- backend/docs/security.md
- backend/docs/deployment.md

Create each document when its phase begins; do not create empty placeholder docs.

Also maintain:

backend/docs/implementation-progress.md

Update it after completing each milestone with:

- Completed tasks.
- Files created or modified.
- Tests executed.
- Tests passed/failed.
- Known issues.
- Remaining tasks.
- Next recommended milestone.

# 25. HOW YOU SHOULD WORK

Follow this exact workflow.

STEP 1:
Inspect the repository and understand its current state (Phase 1 is complete; read `backend/src`, `backend/tests` and `backend/docs`).

STEP 2:
Check installed dependencies, package versions and available development tools.

STEP 3:
Create the implementation plan for the current phase, using the existing folder structure.

STEP 4:
Identify technical risks and missing configuration.

STEP 5:
Implement the current phase only (starting with PHASE 2 — AUTHENTICATION).

STEP 6:
Run TypeScript checks, linting, formatting and tests (from inside `backend/` and `frontend/`).

STEP 7:
Fix errors before declaring the phase complete.

STEP 8:
Update documentation and implementation-progress.md.

STEP 9:
Provide a clear summary of what was implemented, commands to run it, environment variables required and tests executed.

STEP 10:
Wait for my approval before starting the next phase.

Do not implement all remaining phases at once.

I want to understand the architecture and review the implementation as we progress.

When implementing any important feature, explain:

- Why it is needed.
- How it works.
- Which files are involved.
- How data flows through the system.
- What can go wrong.
- How it is tested.

## FINAL EXPECTATION

Build PayFlow as a serious backend engineering and full-stack portfolio project, written in a simple, readable style that follows the existing code structure.

The code must demonstrate that I understand:

- Payment gateway integrations.
- Payment orchestration.
- Idempotency.
- Distributed system failure scenarios.
- Webhook architecture.
- MongoDB transactions.
- Concurrency control.
- Background jobs.
- Financial accounting.
- Double-entry ledgers.
- Refund processing.
- Seller settlements.
- Reconciliation.
- Secure API architecture.

Start by inspecting the repository and implementing PHASE 2 — AUTHENTICATION.

Do not jump to payment integration before authentication and the marketplace are complete.
