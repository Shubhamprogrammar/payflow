"use client";

import type { ReadinessReport } from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { env } from "@/lib/env";
import { fetchReadiness } from "@/services/health";

/** Polls API readiness from the browser, seeded with the server-rendered report. */
export const useReadiness = (initialData: ReadinessReport | undefined) =>
  useQuery({
    queryKey: ["health", "readiness"],
    queryFn: () => fetchReadiness(env.publicApiUrl),
    initialData,
    refetchInterval: 15_000,
    retry: false,
  });
