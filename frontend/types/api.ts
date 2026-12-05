/**
 * Shapes of PayFlow API responses, as documented in the backend's
 * docs/api-specification.md. Kept in sync with the API contract by hand.
 */

export type ApiErrorCode =
  | "VALIDATION_ERROR"
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "IDEMPOTENCY_CONFLICT"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR"
  | "SERVICE_UNAVAILABLE";

export interface ApiSuccess<TData> {
  readonly success: true;
  readonly data: TData;
  readonly meta?: unknown;
}

export interface ApiErrorBody {
  readonly code: ApiErrorCode;
  readonly message: string;
  readonly requestId: string;
  readonly details?: readonly { readonly path: string; readonly message: string }[];
}

export interface ApiFailure {
  readonly success: false;
  readonly error: ApiErrorBody;
}

export type ApiResponse<TData> = ApiSuccess<TData> | ApiFailure;

export interface DependencyHealth {
  readonly status: "up" | "down";
  readonly latencyMs: number;
  readonly error?: string;
}

export interface ReadinessReport {
  readonly status: "ready" | "not_ready";
  readonly checks: Readonly<Record<string, DependencyHealth>>;
  readonly timestamp: string;
}
