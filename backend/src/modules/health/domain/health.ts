import type { DependencyHealth, ReadinessReport } from "../../../types/api.js";

/**
 * A dependency probe: resolves when healthy, rejects (with a reason) when not.
 * Infrastructure provides the concrete probes (MongoDB, Redis, ...).
 */
export type HealthCheck = () => Promise<void>;
export type HealthChecks = Readonly<Record<string, HealthCheck>>;

/** Pure: the service is ready only if every dependency is up. */
export const deriveReadiness = (
  checks: Readonly<Record<string, DependencyHealth>>,
): ReadinessReport["status"] =>
  Object.values(checks).every((check) => check.status === "up") ? "ready" : "not_ready";
