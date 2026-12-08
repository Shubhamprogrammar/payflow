// k6: many customers try to check out the same scarce lamp at the same moment.
// stock is reserved with one conditional update ({ available >= qty }), so at most
// `scarceStock` checkouts may succeed, however many arrive together. the run
// fails if more succeed (overselling) or if anything answers 5xx.
//
//   k6 run -e API_URL=http://127.0.0.1:4100 load-tests/checkout-race.js
//
// needs a fresh seed (the scarce stock stays reserved for CHECKOUT_TTL_MINUTES).
import { check } from "k6";
import http from "k6/http";
import { Counter } from "k6/metrics";

const API = `${__ENV.API_URL || "http://127.0.0.1:4100"}/api/v1`;
const seed = JSON.parse(open("./.seed.json"));

// -e SPREAD=1: each customer buys a different catalogue product instead (the
// same load without one hot product), to compare against the race
const SPREAD = __ENV.SPREAD === "1";

const created = new Counter("checkouts_created");
const soldOut = new Counter("checkouts_refused_no_stock");
const serverErrors = new Counter("server_errors");

const ADDRESS = {
  name: "Load Customer",
  phone: "+919876543210",
  line1: "12 Park Street",
  city: "Kolkata",
  state: "WB",
  postalCode: "700016",
  country: "IN",
};

export const options = {
  scenarios: {
    // every customer once, all at the same time
    race: {
      executor: "per-vu-iterations",
      vus: seed.customers.length,
      iterations: 1,
      maxDuration: "2m",
    },
  },
  thresholds: {
    // the point of the test: never more checkouts than stock
    checkouts_created: [`count<=${SPREAD ? seed.customers.length : seed.scarceStock}`],
    server_errors: ["count==0"],
    // shown per step in the summary (generous: this test is about correctness)
    "http_req_duration{step:login}": ["p(95)<15000"],
    "http_req_duration{step:cart}": ["p(95)<5000"],
    "http_req_duration{step:checkout}": ["p(95)<5000"],
  },
};

const json = (token, step) => ({
  tags: { step },
  headers: {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  },
  // a 409 (sold out) is a correct answer here, not a failed request
  responseCallback: http.expectedStatuses(200, 201, 409),
});

const countErrors = (res) => {
  if (res.status >= 500) serverErrors.add(1);
};

export default function () {
  const email = seed.customers[__VU - 1];
  const login = http.post(
    `${API}/auth/login`,
    JSON.stringify({ email, password: seed.password }),
    json(null, "login"),
  );
  countErrors(login);
  if (!check(login, { "login 200": (r) => r.status === 200 })) return;
  const token = login.json("data.accessToken");

  const item = SPREAD ? seed.catalogue[(__VU - 1) % seed.catalogue.length] : seed.scarce;
  const cart = http.post(
    `${API}/cart/items`,
    JSON.stringify({ productId: item.id, sku: item.sku, quantity: 1 }),
    json(token, "cart"),
  );
  countErrors(cart);
  if (!check(cart, { "added to cart": (r) => r.status === 200 })) return;

  const checkout = http.post(
    `${API}/checkout`,
    JSON.stringify({ shippingAddress: ADDRESS }),
    json(token, "checkout"),
  );
  countErrors(checkout);
  if (checkout.status === 201) created.add(1);
  else if (checkout.status === 409) soldOut.add(1);
  check(checkout, { "checkout 201 or sold out 409": (r) => r.status === 201 || r.status === 409 });
}
