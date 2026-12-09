"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AnalyticsReport } from "@/components/admin/analytics-report";
import { BareSelect } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { QueryState } from "@/components/ui/states";
import { platformAnalyticsApi } from "@/services/admin";

const WINDOWS = ["7", "30", "90", "365"] as const;
type Interval = "day" | "week" | "month";

export default function AnalyticsPage() {
  // "now" is fixed when the page opens, so the query key stays stable
  const [now] = useState(() => Date.now());
  const [days, setDays] = useState<(typeof WINDOWS)[number]>("30");
  const [interval, setStep] = useState<Interval>("day");
  const [currency, setCurrency] = useState("INR");
  const from = new Date(now - Number(days) * 86_400_000).toISOString();
  const to = new Date(now).toISOString();

  const query = useQuery({
    queryKey: ["admin", "analytics", from, interval, currency],
    queryFn: () => platformAnalyticsApi.get({ from, to, interval, currency }),
  });

  return (
    <>
      <PageHeader
        kicker="The almanac"
        title="Platform analytics"
        actions={
          <>
            <BareSelect
              aria-label="Window"
              value={days}
              onChange={(event) => setDays(event.target.value as (typeof WINDOWS)[number])}
              options={WINDOWS.map((d) => ({ value: d, label: `Last ${d} days` }))}
            />
            <BareSelect
              aria-label="Interval"
              value={interval}
              onChange={(event) => setStep(event.target.value as Interval)}
              options={[
                { value: "day", label: "By day" },
                { value: "week", label: "By week" },
                { value: "month", label: "By month" },
              ]}
            />
            <BareSelect
              aria-label="Currency"
              value={currency}
              onChange={(event) => setCurrency(event.target.value)}
              options={[
                { value: "INR", label: "INR" },
                { value: "USD", label: "USD" },
              ]}
            />
          </>
        }
      />
      <QueryState query={query} loadingLabel="Tallying the almanac…">
        {(report) => <AnalyticsReport report={report} />}
      </QueryState>
    </>
  );
}
