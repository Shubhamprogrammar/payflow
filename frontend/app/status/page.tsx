import type { ReadinessReport } from "@/types/api";
import type { Metadata } from "next";
import { SystemStatus } from "@/components/status/system-status";
import { PageHeader } from "@/components/ui/page-header";
import { env } from "@/lib/env";
import { fetchReadiness } from "@/services/health";

export const metadata: Metadata = { title: "Press room status" };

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
      <PageHeader kicker="Press room" title="Is the press running?">
        Live readiness of the API and its dependencies, checked every 15 seconds.
      </PageHeader>
      <SystemStatus initialReport={initialReport} />
    </div>
  );
}
