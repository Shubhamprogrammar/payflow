import type { ReadinessReport } from "@/types/api";
import type { Metadata } from "next";
import { SystemStatus } from "@/components/status/system-status";
import { env } from "@/lib/env";
import { fetchReadiness } from "@/services/health";

export const metadata: Metadata = { title: "System status" };

// Always render with live data; never cache a health report.
export const dynamic = "force-dynamic";

const loadInitialReport = async (): Promise<ReadinessReport | undefined> => {
  try {
    return await fetchReadiness(env.serverApiUrl);
  } catch {
    return undefined;
  }
};

export default async function StatusPage() {
  const initialReport = await loadInitialReport();

  return (
    <div className="mx-auto max-w-3xl px-6 py-14">
      <p className="text-brand-600 text-sm font-semibold">Operations</p>
      <h1 className="text-ink-950 mt-1 text-3xl font-semibold tracking-tight">System status</h1>
      <p className="text-ink-700 mt-2 text-sm">
        Live readiness of the API and its dependencies, refreshed every 15 seconds.
      </p>
      <div className="mt-8">
        <SystemStatus initialReport={initialReport} />
      </div>
    </div>
  );
}
