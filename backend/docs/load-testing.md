# Load testing

k6 scripts that put the API under load, and what they showed (Phase 10). Code: `load-tests/seed.ts` (test data), `load-tests/browse.js`, `load-tests/checkout-race.js`.

## Running them

Needs [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) and the Compose MongoDB and Redis. Use a **throwaway database**: the seed adds users with a known password, and it refuses any `MONGODB_URI` without `load` in it.

```bash
cd backend
npm run infra:up && npm run build

# the api on port 4100, with rate limits raised (100 customers come from one IP)
cat > .env.load <<'EOF'
NODE_ENV=development
PORT=4100
MONGODB_URI=mongodb://127.0.0.1:27018/payflow_load?replicaSet=rs0&directConnection=true
REDIS_URL=redis://127.0.0.1:6380/2
CORS_ORIGINS=http://localhost:3000
JWT_ACCESS_SECRET=load-test-secret-that-is-at-least-32-characters
RATE_LIMIT_MAX=1000000
AUTH_RATE_LIMIT_MAX=1000000
LOG_LEVEL=warn
EOF
node --env-file=.env.load dist/server.js &

# data, then the tests (re-seed before each checkout race: held stock stays held)
LOAD_API_URL=http://127.0.0.1:4100 LOAD_CUSTOMERS=100 LOAD_SCARCE_STOCK=10 npm run load:seed
k6 run -e API_URL=http://127.0.0.1:4100 -e VUS=100 load-tests/browse.js
k6 run -e API_URL=http://127.0.0.1:4100 load-tests/checkout-race.js
k6 run -e API_URL=http://127.0.0.1:4100 -e SPREAD=1 load-tests/checkout-race.js

# afterwards
docker exec payflow-mongo-1 mongosh --quiet payflow_load --eval 'db.dropDatabase()'
```

Both scripts have thresholds, so `k6 run` exits non-zero when a budget or a correctness rule is broken.

## What each test checks

| Script             | Load                                                                                                             | Pass rules                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `browse.js`        | Ramp to `VUS` shoppers (default 50) for a minute: search, filter by category, product page, 0.5–2.5 s think time | < 1% failed requests; search p95 < 300 ms; product page p95 < 200 ms                           |
| `checkout-race.js` | Every seeded customer at the same instant: log in, add the scarce lamp, check out                                | **Checkouts created ≤ stock** (no overselling); no 5xx; a "sold out" `409` is a correct answer |

`-e SPREAD=1` runs the same burst with each customer buying a different catalogue product. Comparing it with the race separates hot-product contention from general load.

## Results (2026-12-08)

Machine: a 4-core laptop running the API (one Node process, workers on), MongoDB 8.2 (single-node replica set) and Redis in Docker, plus k6, all on the same machine. Treat the numbers as relative, not as production capacity.

**Catalogue, 100 shoppers:**

| Metric                    | Result                            |
| ------------------------- | --------------------------------- |
| Requests                  | 10,896 in 70 s, 0 failed          |
| Throughput                | 153 req/s (bounded by think time) |
| Search p95 / median       | 155 ms / 23 ms                    |
| Product page p95 / median | 125 ms / 18 ms                    |

**Checkout race, 100 customers at once:**

| Run                                 | Checkouts created | Refused (sold out) | 5xx | Login p95 | Add to cart p95 | Checkout p95 |
| ----------------------------------- | ----------------- | ------------------ | --- | --------- | --------------- | ------------ |
| Scarce lamp, stock 10               | **10**            | 90                 | 0   | 7.5 s     | 0.79 s          | 5.7 s        |
| Same lamp, stock 1000 (all succeed) | 100               | 0                  | 0   | –         | –               | 11.4 s       |
| `SPREAD=1` (20 different products)  | 100               | 0                  | 0   | 8.1 s     | 0.73 s          | 3.1 s        |
| One customer alone (baseline)       | 1                 | 0                  | 0   | 0.10 s    | 0.02 s          | 0.03–0.04 s  |

## What it means

- **No overselling under real concurrency.** 100 simultaneous checkouts for 10 lamps produced exactly 10 orders and 90 clean "sold out" answers. The conditional stock update inside the checkout transaction holds, as the integration tests already showed with smaller numbers.
- **Login is CPU-bound by design.** Argon2id takes about 100 ms of CPU per verification, and Node runs it on a 4-thread pool, so 100 logins at once queue for about 8 s. That's roughly 12–13 logins per second per instance on this machine. It is deliberate (expensive password guessing), and the auth rate limit keeps it from being abused. Handle bigger login spikes with more instances, not weaker hashing.
- **One hot product serializes checkouts.** Every checkout of the same product updates the same document inside a transaction. Concurrent transactions conflict and MongoDB retries them, so 100 buyers of one SKU take about 11 s end to end. Spread over 20 products the same burst finishes in about 3 s. Alone, a checkout takes 30–40 ms.
- **The catalogue is comfortable.** Reads stay well inside budget at 100 concurrent shoppers.

## Recommendations (not done; left for when traffic needs it)

1. **Flash sales on one SKU:** queue checkouts per product, or take the stock hold with a conditional update _before_ the multi-document transaction (releasing it if the transaction fails). Either way, conflicts stop turning into retries.
2. **More instances:** the API is stateless (sessions in MongoDB, rate limits and jobs in Redis), so login and checkout capacity scale with instances. Each instance also runs the workers, and every job is idempotent.
3. **Catalogue caching:** a short CDN or Redis cache on public product pages, if reads ever dominate.
4. Re-run these scripts against the staging deploy (Render + Atlas) to get real production numbers. Network latency to Atlas will raise every figure.
