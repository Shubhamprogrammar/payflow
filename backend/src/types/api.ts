import type { CurrencyCode, ErrorCode } from "../config/constants.js";

// money is always a whole number of paise, never a decimal
export interface Money {
  amountPaise: number;
  currency: CurrencyCode;
}

export interface ApiErrorDetail {
  path: string;
  message: string;
}

// every error response looks like { success: false, error: {...} }
export interface ApiErrorBody {
  code: ErrorCode;
  message: string;
  requestId: string;
  details?: ApiErrorDetail[];
}

export interface DependencyHealth {
  status: "up" | "down";
  latencyMs: number;
  error?: string;
}

export interface LivenessReport {
  status: "ok";
  uptimeSeconds: number;
  timestamp: string;
}

export interface ReadinessReport {
  status: "ready" | "not_ready";
  checks: Record<string, DependencyHealth>;
  timestamp: string;
}
