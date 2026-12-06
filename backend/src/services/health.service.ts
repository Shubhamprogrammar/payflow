import type { DependencyHealth, LivenessReport, ReadinessReport } from "../types/api.js";

// a check resolves when the dependency is fine and throws when it is not
export type HealthCheck = () => Promise<void>;
export type HealthChecks = Record<string, HealthCheck>;

// liveness only says the server process is running, it does not call the db
export const getLiveness = (): LivenessReport => ({
  status: "ok",
  uptimeSeconds: Math.round(process.uptime()),
  timestamp: new Date().toISOString(),
});

// rejects if the promise takes longer than timeoutMs
const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number, label: string) => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

const runCheck = async (
  name: string,
  check: HealthCheck,
  timeoutMs: number,
): Promise<DependencyHealth> => {
  const start = performance.now();
  try {
    await withTimeout(check(), timeoutMs, `${name} health check`);
    return { status: "up", latencyMs: Math.round(performance.now() - start) };
  } catch (error) {
    return {
      status: "down",
      latencyMs: Math.round(performance.now() - start),
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
};

// readiness runs every check at the same time, ready only if all of them are up
export const getReadiness = async (
  checks: HealthChecks,
  timeoutMs: number,
): Promise<ReadinessReport> => {
  const results: Record<string, DependencyHealth> = {};
  await Promise.all(
    Object.entries(checks).map(async ([name, check]) => {
      results[name] = await runCheck(name, check, timeoutMs);
    }),
  );

  // keep the same order as the checks were given
  const ordered: Record<string, DependencyHealth> = {};
  for (const name of Object.keys(checks)) {
    const result = results[name];
    if (result) ordered[name] = result;
  }

  const allUp = Object.values(ordered).every((check) => check.status === "up");
  return {
    status: allUp ? "ready" : "not_ready",
    checks: ordered,
    timestamp: new Date().toISOString(),
  };
};
