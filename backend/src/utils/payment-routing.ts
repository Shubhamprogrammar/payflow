import type { PaymentMethod, PaymentProviderName } from "../config/constants.js";

// picks the provider for a NEW provider order. pure, so every rule is easy to test.
// never used to move a payment that may already be paid: switching providers
// first proves the old order cannot be charged (see payment.service).

export interface RoutingCandidate {
  name: PaymentProviderName;
  // keys are set, so an adapter exists
  configured: boolean;
  enabled: boolean;
  // lower goes first
  priority: number;
  // what the admin allows, already limited to what the adapter can do
  currencies: readonly string[];
  // empty = every country
  countries: readonly string[];
  methods: readonly PaymentMethod[];
  // false while the circuit breaker is open
  healthy: boolean;
}

export interface RoutingRequest {
  currency: string;
  // billing/shipping country (ISO 3166 alpha-2), null when unknown
  country: string | null;
  // what the customer picked, null = any
  method: PaymentMethod | null;
  // providers that must not be picked (the one being switched away from)
  exclude?: readonly PaymentProviderName[];
}

export type SkipReason =
  "NOT_CONFIGURED" | "DISABLED" | "EXCLUDED" | "CURRENCY" | "COUNTRY" | "METHOD" | "UNHEALTHY";

export interface RoutingResult {
  chosen: PaymentProviderName | null;
  // every provider that could take it, best first
  eligible: PaymentProviderName[];
  skipped: { name: PaymentProviderName; reason: SkipReason }[];
}

// the first rule a provider fails, in a fixed order (so the reason is stable)
const skipReason = (c: RoutingCandidate, request: RoutingRequest): SkipReason | null => {
  if (!c.configured) return "NOT_CONFIGURED";
  if (!c.enabled) return "DISABLED";
  if (request.exclude?.includes(c.name)) return "EXCLUDED";
  if (!c.currencies.includes(request.currency)) return "CURRENCY";
  if (c.countries.length > 0 && (!request.country || !c.countries.includes(request.country))) {
    return "COUNTRY";
  }
  if (request.method && !c.methods.includes(request.method)) return "METHOD";
  if (!c.healthy) return "UNHEALTHY";
  return null;
};

export const routePayment = (
  candidates: readonly RoutingCandidate[],
  request: RoutingRequest,
): RoutingResult => {
  const skipped: RoutingResult["skipped"] = [];
  const eligible: RoutingCandidate[] = [];
  for (const candidate of candidates) {
    const reason = skipReason(candidate, request);
    if (reason) skipped.push({ name: candidate.name, reason });
    else eligible.push(candidate);
  }
  // ties are broken by name so the choice never depends on database order
  eligible.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  return {
    chosen: eligible[0]?.name ?? null,
    eligible: eligible.map((c) => c.name),
    skipped,
  };
};
