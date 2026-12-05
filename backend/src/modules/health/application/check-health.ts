import type { DependencyHealth, LivenessReport, ReadinessReport } from "../../../types/api.js";
import { withTimeout } from "../../../utils/timeout.js";
import { deriveReadiness, type HealthChecks } from "../domain/health.js";

export interface HealthDependencies {
  readonly checks: HealthChecks;
  readonly timeoutMs: number;
  /** Monotonic clock in ms, used for latency measurement. */
  readonly monotonicNow: () => number;
  readonly wallClock: () => Date;
  readonly uptimeSeconds: () => number;
}

/** Liveness: the process is running and the event loop responds. No dependency calls. */
export const getLiveness =
  (dependencies: Pick<HealthDependencies, "wallClock" | "uptimeSeconds">) =>
  (): LivenessReport => ({
    status: "ok",
    uptimeSeconds: Math.round(dependencies.uptimeSeconds()),
    timestamp: dependencies.wallClock().toISOString(),
  });

const runCheck = async (
  name: string,
  check: () => Promise<void>,
  dependencies: HealthDependencies,
): Promise<DependencyHealth> => {
  const startedAt = dependencies.monotonicNow();
  try {
    await withTimeout(check(), dependencies.timeoutMs, `${name} health check`);
    return { status: "up", latencyMs: Math.round(dependencies.monotonicNow() - startedAt) };
  } catch (error) {
    return {
      status: "down",
      latencyMs: Math.round(dependencies.monotonicNow() - startedAt),
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
};

/**
 * Readiness: can this instance serve traffic? Runs all probes concurrently, each
 * bounded by a timeout, so a hung dependency cannot hang the probe itself.
 */
export const getReadiness =
  (dependencies: HealthDependencies) => async (): Promise<ReadinessReport> => {
    const entries = await Promise.all(
      Object.entries(dependencies.checks).map(
        async ([name, check]) => [name, await runCheck(name, check, dependencies)] as const,
      ),
    );
    const checks = Object.fromEntries(entries);
    return {
      status: deriveReadiness(checks),
      checks,
      timestamp: dependencies.wallClock().toISOString(),
    };
  };
