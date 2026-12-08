// k6: the public catalogue under load (search, filters, product pages).
// these are the busiest pages and need no login, so they show raw api + mongodb
// throughput. see docs/load-testing.md for how to run it and what the numbers mean.
//
//   k6 run -e API_URL=http://127.0.0.1:4100 load-tests/browse.js
import { check, sleep } from "k6";
import http from "k6/http";

const API = `${__ENV.API_URL || "http://127.0.0.1:4100"}/api/v1`;
const seed = JSON.parse(open("./.seed.json"));

export const options = {
  scenarios: {
    shoppers: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "15s", target: Number(__ENV.VUS || 50) },
        { duration: __ENV.HOLD || "45s", target: Number(__ENV.VUS || 50) },
        { duration: "10s", target: 0 },
      ],
    },
  },
  // the budget: fail the run if the catalogue gets slow or errors
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{page:search}": ["p(95)<300"],
    "http_req_duration{page:product}": ["p(95)<200"],
  },
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];

export default function () {
  const words = ["lamp", "brass", "scarce", "load"];
  const search = http.get(`${API}/products?q=${pick(words)}&limit=20`, {
    tags: { page: "search" },
  });
  check(search, { "search 200": (r) => r.status === 200 });

  const filtered = http.get(`${API}/products?category=home&sort=price_asc&limit=20`, {
    tags: { page: "search" },
  });
  check(filtered, { "filter 200": (r) => r.status === 200 });

  const product = pick(seed.catalogue);
  const page = http.get(`${API}/products/${product.slug}`, { tags: { page: "product" } });
  check(page, { "product 200": (r) => r.status === 200 });

  // a person reads the page for a moment
  sleep(Math.random() * 2 + 0.5);
}
