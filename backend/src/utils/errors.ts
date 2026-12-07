import type { ErrorCode } from "../config/constants.js";
import type { ApiErrorDetail } from "../types/api.js";

// an error we throw on purpose, the error middleware turns it into a json response
export interface AppError extends Error {
  isAppError: true;
  code: ErrorCode;
  statusCode: number;
  details?: ApiErrorDetail[];
}

const statusCodes: Record<ErrorCode, number> = {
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

export const createAppError = (
  code: ErrorCode,
  message: string,
  details?: ApiErrorDetail[],
  cause?: unknown,
): AppError => {
  const error = new Error(message, cause === undefined ? undefined : { cause });
  return Object.assign(error, {
    name: "AppError",
    isAppError: true as const,
    code,
    statusCode: statusCodes[code],
    ...(details ? { details } : {}),
  });
};

export const isAppError = (error: unknown): error is AppError =>
  error instanceof Error && (error as Partial<AppError>).isAppError === true;

// short helpers so we can write `throw notFound("User not found")`
export const validationError = (details: ApiErrorDetail[]) =>
  createAppError("VALIDATION_ERROR", "Request validation failed", details);
export const badRequest = (message: string) => createAppError("BAD_REQUEST", message);
export const unauthorized = (message = "Authentication required") =>
  createAppError("UNAUTHORIZED", message);
export const forbidden = (message = "You do not have permission to perform this action") =>
  createAppError("FORBIDDEN", message);
export const notFound = (message = "Resource not found") => createAppError("NOT_FOUND", message);
export const conflict = (message: string) => createAppError("CONFLICT", message);

// mongodb error 11000 = a unique index rejected the write (e.g. two requests raced)
export const isDuplicateKeyError = (error: unknown) =>
  (error as { code?: unknown } | null)?.code === 11000;
