import type { ReadinessReport } from "@/types/api";
import { apiRequest } from "@/lib/api-client";

export const fetchReadiness = async (baseUrl: string): Promise<ReadinessReport> => {
  const result = await apiRequest<ReadinessReport>(baseUrl, "/health/ready", { cache: "no-store" });
  return result.data;
};
