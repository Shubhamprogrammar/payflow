# PayFlow web app

Next.js 16 (App Router) + React 19 + Tailwind CSS 4 + TanStack Query. All data comes from the PayFlow API.

## Run

```bash
npm install
cp .env.example .env.local    # optional; defaults to http://localhost:4000
npm run dev                   # http://localhost:3000
```

The API must be running (see `../backend`).

## Commands

| Command                   | What it does         |
| ------------------------- | -------------------- |
| `npm run dev`             | Dev server on :3000  |
| `npm run build` / `start` | Production build/run |
| `npm run typecheck`       | TypeScript           |
| `npm run lint`            | ESLint (Next.js)     |
| `npm run format`          | Prettier             |

## Environment

| Variable              | Default                 | Notes                                                  |
| --------------------- | ----------------------- | ------------------------------------------------------ |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | API origin used by the browser                         |
| `API_URL_INTERNAL`    | `NEXT_PUBLIC_API_URL`   | API origin used by server components (private network) |

## Layout

```text
app/
  page.tsx, shop/, products/[slug]/, stores/[slug]/   public bazaar (server-rendered)
  cart/, checkout/, checkout/[id]/pay|done/           buy flow (Razorpay / Stripe)
  (auth)/                                             login, register, verify-email, password reset
  account/                                            "My Pocket": customer room
  seller/                                             "The Stall": seller room
  admin/                                              "Back Office": admin room
components/
  ui/          the design kit (buttons, fields, stamps, tables, modal, charts...)
  layout/      site header/footer and the role-locked dashboard shell
  shop/, checkout/, account/, seller/, admin/, shared/   feature components
hooks/       auth session, cart, toasts, mutations
services/    one typed function per API endpoint, grouped by area
lib/         API client (lib/http.ts adds the token + refresh), env, constants, formatting
types/       API response shapes (mirror of backend/docs/api-specification.md)
```

## Auth

The access token is kept in memory only. The refresh token is the API's httpOnly
`payflow_refresh` cookie, so every browser call uses `credentials: "include"`. On load,
and on any `401`, `lib/http.ts` calls `POST /auth/refresh` once (with `X-PayFlow-CSRF: 1`)
and retries. Role checks in the UI only shape navigation; the API enforces every permission.

## Design: "Bazaar Press"

A printed market zine rather than a dashboard: warm paper, heavy ink borders, offset
"print" shadows and four risograph spot colours (rose, cobalt, marigold, mint). Statuses are
rubber stamps, orders are torn receipts, bookings are ticket stubs and the ledger is ruled
paper. Fonts: Fraunces (display), Bricolage Grotesque (body), Space Mono (labels).
Tokens and utilities (`.receipt`, `.ticket`, `.ruled`, `.halftone`) live in `app/globals.css`.
