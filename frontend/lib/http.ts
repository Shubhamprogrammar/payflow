import type { AuthSession } from "@/types/api";
import { apiRequest, isApiClientError, toPage, type ApiResult, type Page } from "@/lib/api-client";
import { env } from "@/lib/env";

/**
 * Browser API calls. The access token lives only in memory; the refresh token
 * is an httpOnly cookie on the API origin. A 401 triggers one refresh and one retry.
 */

let accessToken: string | null = null;
let refreshing: Promise<AuthSession | null> | null = null;
// bumped on every session change, so a slow refresh cannot undo a newer login
let sessionVersion = 0;
const listeners = new Set<(session: AuthSession | null) => void>();

export const setSession = (session: AuthSession | null) => {
  sessionVersion += 1;
  accessToken = session?.accessToken ?? null;
  for (const listener of listeners) listener(session);
};

export const onSessionChange = (listener: (session: AuthSession | null) => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// one refresh at a time: the backend rotates the cookie on every refresh
export const refreshSession = (): Promise<AuthSession | null> => {
  const startedAt = sessionVersion;
  refreshing ??= apiRequest<AuthSession>(env.publicApiUrl, "/auth/refresh", {
    method: "POST",
    credentials: "include",
    headers: { "X-PayFlow-CSRF": "1" },
  })
    .then((result) => {
      setSession(result.data);
      return result.data;
    })
    .catch(() => {
      // someone signed in while this refresh was in flight: keep their session
      if (sessionVersion !== startedAt && accessToken) return null;
      setSession(null);
      return null;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
};

interface Options {
  readonly body?: unknown;
  readonly idempotencyKey?: string;
  readonly headers?: Record<string, string>;
}

const send = async <T>(method: string, path: string, options: Options = {}, retry = true) => {
  const isForm = options.body instanceof FormData;
  const headers: Record<string, string> = { ...options.headers };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
  if (options.body !== undefined && !isForm) headers["Content-Type"] = "application/json";

  try {
    return await apiRequest<T>(env.publicApiUrl, path, {
      method,
      credentials: "include",
      cache: "no-store",
      headers,
      body:
        options.body === undefined
          ? undefined
          : isForm
            ? (options.body as FormData)
            : JSON.stringify(options.body),
    });
  } catch (error) {
    if (retry && isApiClientError(error) && error.status === 401 && !path.startsWith("/auth/")) {
      const session = await refreshSession();
      if (session) return send<T>(method, path, options, false);
    }
    throw error;
  }
};

export const http = {
  get: async <T>(path: string) => (await send<T>("GET", path)).data,
  page: async <T>(path: string): Promise<Page<T>> => toPage(await send<T[]>("GET", path)),
  post: async <T>(path: string, body?: unknown, idempotencyKey?: string) =>
    (await send<T>("POST", path, { body, idempotencyKey })).data,
  patch: async <T>(path: string, body: unknown) => (await send<T>("PATCH", path, { body })).data,
  put: async <T>(path: string, body: unknown) => (await send<T>("PUT", path, { body })).data,
  del: async <T>(path: string) => (await send<T>("DELETE", path)).data,
  raw: <T>(method: string, path: string, options?: Options): Promise<ApiResult<T>> =>
    send<T>(method, path, options),
};

// a fresh key per user action; reuse the same key when retrying that action
export const newIdempotencyKey = () => crypto.randomUUID();
