# PayFlow

PayFlow is a hybrid multi-vendor marketplace and payment orchestration platform. Customers buy physical goods, digital products and bookable services from many sellers in one checkout. Behind that checkout is a provider-independent payment layer (Razorpay primary, Stripe adapter), idempotent APIs, verified webhooks, refunds, a double-entry ledger, seller settlements and reconciliation.

> **Status: backend Phases 1–10 complete** (auth, marketplace, checkout, Razorpay + Stripe orchestration, webhooks, refunds, double-entry ledger, settlements, reconciliation, production hardening), plus bookings, notifications and analytics. The frontend so far has the landing and status pages; the dashboards are still to build. See [backend/docs/implementation-progress.md](backend/docs/implementation-progress.md).

## Layout

```text
payflow/
├── backend/    Express 5 + TypeScript API, MongoDB (replica set), Redis, Docker, docs
└── frontend/   Next.js 16 + Tailwind CSS 4 web app
```

The two apps are fully independent. Each has its own dependencies and config, and is run from its own folder. They talk only over the HTTP API (`/api/v1`).

## Quick start

Requirements: Node.js 22.12+, Docker with Compose v2.

```bash
# Terminal 1: API on http://localhost:4000
cd backend
npm install
npm run infra:up          # MongoDB replica set (:27018) + Redis (:6380) in Docker
cp .env.example .env
npm run dev

# Terminal 2: web app on http://localhost:3000
cd frontend
npm install
npm run dev
```

Open <http://localhost:3000/status> to see live API health.

- Backend details: [backend/README.md](backend/README.md)
- Frontend details: [frontend/README.md](frontend/README.md)
- Deploying (Render + Atlas + Vercel): [backend/docs/deployment.md](backend/docs/deployment.md)

Before pushing, run `npm run check` in each app (format, typecheck, lint, tests, build).
