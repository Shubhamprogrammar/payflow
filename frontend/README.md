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
app/         routes (/, /status), layout, providers, global styles
components/  layout, ui, feature components
hooks/       TanStack Query hooks
services/    API calls per resource
lib/         API client, env, constants, helpers
types/       API response shapes (mirror of backend/docs/api-specification.md)
```
