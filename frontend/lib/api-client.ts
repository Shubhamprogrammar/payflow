import { API_PREFIX } from "@/lib/constants";
import type { ApiErrorBody, ApiResponse } from "@/types/api";

/**
 * Thin typed wrapper over fetch for the PayFlow API envelope.
 * All business data comes from the backend; this layer only transports it.
 */
export interface ApiClientError extends Error {
  readonly kind: "ApiClientError";
  readonly status: number;
  readonly code: ApiErrorBody["code"] | "NETWORK_ERROR" | "INVALID_RESPONSE";
  readonly requestId?: string;
}

const apiClientError = (
  message: string,
  status: number,
  code: ApiClientError["code"],
  requestId?: string,
): ApiClientError =>
  Object.assign(new Error(message), {
    name: "ApiClientError",
    kind: "ApiClientError" as const,
    status,
    code,
    ...(requestId ? { requestId } : {}),
  });

export const isApiClientError = (error: unknown): error is ApiClientError =>
  error instanceof Error && (error as Partial<ApiClientError>).kind === "ApiClientError";

const isEnvelope = (value: unknown): value is ApiResponse<unknown> =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { success?: unknown }).success === "boolean";

export interface ApiResult<T> {
  readonly status: number;
  readonly data: T;
}

export const apiRequest = async <T>(
  baseUrl: string,
  path: string,
  init: RequestInit = {},
): Promise<ApiResult<T>> => {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${API_PREFIX}${path}`, {
      ...init,
      headers: { Accept: "application/json", ...init.headers },
    });
  } catch (cause) {
    throw Object.assign(apiClientError("Could not reach the PayFlow API", 0, "NETWORK_ERROR"), {
      cause,
    });
  }

  const body: unknown = await response.json().catch(() => undefined);
  if (!isEnvelope(body)) {
    throw apiClientError("Unexpected response from the API", response.status, "INVALID_RESPONSE");
  }
  if (!body.success) {
    throw apiClientError(
      body.error.message,
      response.status,
      body.error.code,
      body.error.requestId,
    );
  }
  // Some endpoints (e.g. readiness → 503) return a success envelope with a non-2xx status.
  return { status: response.status, data: body.data as T };
};
