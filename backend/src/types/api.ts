/**
 * API transport types: response envelopes, money and health report shapes.
 * Only plain data shapes live here: no runtime logic.
 */
import type { CurrencyCode, ErrorCode, UserRole } from "../config/constants.js";

export type { CurrencyCode, ErrorCode, UserRole };

/** A monetary amount in the currency's minor unit (paise for INR). Always an integer. */
export interface Money {
  readonly amountPaise: number;
  readonly currency: CurrencyCode;
}

export interface PaginationMeta {
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly totalPages: number;
}

export interface ApiSuccess<TData, TMeta = undefined> {
  readonly success: true;
  readonly data: TData;
  readonly meta?: TMeta;
}

export interface ApiErrorDetail {
  readonly path: string;
  readonly message: string;
}

export interface ApiErrorBody {
  readonly code: ErrorCode;
  readonly message: string;
  readonly requestId: string;
  readonly details?: readonly ApiErrorDetail[];
}

export interface ApiFailure {
  readonly success: false;
  readonly error: ApiErrorBody;
}

export type ApiResponse<TData, TMeta = undefined> = ApiSuccess<TData, TMeta> | ApiFailure;

export type HealthStatus = "up" | "down";

export interface DependencyHealth {
  readonly status: HealthStatus;
  readonly latencyMs: number;
  readonly error?: string;
}

export interface LivenessReport {
  readonly status: "ok";
  readonly uptimeSeconds: number;
  readonly timestamp: string;
}

export interface ReadinessReport {
  readonly status: "ready" | "not_ready";
  readonly checks: Readonly<Record<string, DependencyHealth>>;
  readonly timestamp: string;
}
