import type { ErrorCode } from "../config/constants.js";
import type { ApiErrorDetail } from "../types/api.js";

/**
 * Application errors are plain `Error` objects tagged with a discriminant, built by
 * factory functions (no class hierarchy). The centralized error handler maps them to
 * HTTP responses; anything that is not an AppError is treated as an unexpected 500.
 */
export interface AppError extends Error {
  readonly kind: "AppError";
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details?: readonly ApiErrorDetail[];
}

export const ERROR_STATUS: Readonly<Record<ErrorCode, number>> = {
  VALIDATION_ERROR: 400,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  IDEMPOTENCY_CONFLICT: 422,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
};

interface AppErrorParams {
  readonly code: ErrorCode;
  readonly message: string;
  readonly details?: readonly ApiErrorDetail[];
  readonly cause?: unknown;
}

export const createAppError = ({ code, message, details, cause }: AppErrorParams): AppError =>
  Object.assign(new Error(message, cause === undefined ? undefined : { cause }), {
    name: "AppError",
    kind: "AppError" as const,
    code,
    statusCode: ERROR_STATUS[code],
    ...(details ? { details } : {}),
  });

export const isAppError = (error: unknown): error is AppError =>
  error instanceof Error && (error as Partial<AppError>).kind === "AppError";

export const appErrors = {
  validation: (details: readonly ApiErrorDetail[], message = "Request validation failed") =>
    createAppError({ code: "VALIDATION_ERROR", message, details }),
  badRequest: (message: string) => createAppError({ code: "BAD_REQUEST", message }),
  unauthorized: (message = "Authentication required") =>
    createAppError({ code: "UNAUTHORIZED", message }),
  forbidden: (message = "You do not have permission to perform this action") =>
    createAppError({ code: "FORBIDDEN", message }),
  notFound: (message = "Resource not found") => createAppError({ code: "NOT_FOUND", message }),
  conflict: (message: string) => createAppError({ code: "CONFLICT", message }),
  serviceUnavailable: (message = "Service temporarily unavailable", cause?: unknown) =>
    createAppError({ code: "SERVICE_UNAVAILABLE", message, cause }),
} as const;
