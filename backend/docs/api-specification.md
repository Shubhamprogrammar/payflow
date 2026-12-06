# API specification

Base path: **`/api/v1`**. JSON only. A machine-readable OpenAPI document will be generated from the Zod schemas starting in Phase 2.

## Conventions

### Success envelope

```json
{
  "success": true,
  "data": { "...": "..." },
  "meta": { "page": 1, "limit": 20, "total": 57, "totalPages": 3 }
}
```

`meta` appears only on paginated or otherwise annotated responses.

### Error envelope

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "requestId": "8e0b1c1e-...",
    "details": [{ "path": "body.quantity", "message": "Too small: expected number to be >0" }]
  }
}
```

- `requestId` matches the `X-Request-Id` response header and the server logs. Quote it in bug reports.
- 5xx responses never include internal messages or stack traces.

### Error codes

| Code                     | HTTP | Meaning                                                    |
| ------------------------ | ---- | ---------------------------------------------------------- |
| `VALIDATION_ERROR`       | 400  | Body/query/params failed schema validation (`details`)     |
| `BAD_REQUEST`            | 400  | Malformed request (e.g. invalid JSON)                      |
| `UNAUTHORIZED`           | 401  | Missing/invalid credentials                                |
| `FORBIDDEN`              | 403  | Authenticated but not permitted                            |
| `NOT_FOUND`              | 404  | Unknown route or resource                                  |
| `CONFLICT`               | 409  | State conflict (duplicate, invalid transition)             |
| `PAYLOAD_TOO_LARGE`      | 413  | Body exceeds `REQUEST_BODY_LIMIT`                          |
| `UNSUPPORTED_MEDIA_TYPE` | 415  | Body is not `application/json`                             |
| `IDEMPOTENCY_CONFLICT`   | 422  | Idempotency-Key reused with a different payload (Phase 6)  |
| `RATE_LIMITED`           | 429  | Too many requests; see `RateLimit` / `Retry-After` headers |
| `INTERNAL_ERROR`         | 500  | Unexpected error (logged with the request id)              |
| `SERVICE_UNAVAILABLE`    | 503  | Dependency unavailable                                     |

### Headers

| Header                          | Direction | Notes                                                                                          |
| ------------------------------- | --------- | ---------------------------------------------------------------------------------------------- |
| `X-Request-Id`                  | both      | Optional on requests (8–128 chars of `[A-Za-z0-9._-]`); always present on responses            |
| `Idempotency-Key`               | request   | Required on money-moving POSTs from Phase 6 (8–128 chars of `[A-Za-z0-9_-]`, UUID recommended) |
| `RateLimit`, `RateLimit-Policy` | response  | IETF draft-8 rate-limit headers                                                                |

### Pagination (from Phase 2)

Query: `page` (≥1, default 1), `limit` (1–100, default 20). Schema: `paginationQuerySchema` in `src/utils/validation.ts`.

## Implemented endpoints

### `GET /api/v1/health/live`

Liveness probe. Returns `200` whenever the process can serve requests. It never touches dependencies, and it is not rate-limited.

```json
{
  "success": true,
  "data": { "status": "ok", "uptimeSeconds": 42, "timestamp": "2026-12-05T16:00:00.000Z" }
}
```

### `GET /api/v1/health/ready`

Readiness probe. Runs every dependency check concurrently, each bounded by `HEALTH_CHECK_TIMEOUT_MS`.

- `200` when all checks are `up`; `503` when any is `down`, or while the instance is shutting down (`lifecycle` check).
- Uses the **success** envelope even with `503`, because the report itself is the payload. This is the only endpoint that does so.

```json
{
  "success": true,
  "data": {
    "status": "ready",
    "checks": {
      "mongodb": { "status": "up", "latencyMs": 4 },
      "redis": { "status": "up", "latencyMs": 2 },
      "lifecycle": { "status": "up", "latencyMs": 0 }
    },
    "timestamp": "2026-12-05T16:00:00.000Z"
  }
}
```

`mongodb` is `up` only if the node is a writable primary. `redis` is `up` when `PING` returns `PONG`.

## Planned endpoint groups

`/auth`, `/users`, `/sellers`, `/stores`, `/products`, `/cart`, `/checkout`, `/orders`, `/payments`, `/payment-providers`, `/payment-routing`, `/refunds`, `/webhooks`, `/ledger`, `/commissions`, `/settlements`, `/reconciliation`, `/bookings`, `/entitlements`, `/notifications`, `/admin`, `/analytics`. Each group is documented here when its phase lands.
