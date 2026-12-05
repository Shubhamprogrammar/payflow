import { z } from "zod";

/**
 * Environment configuration.
 *
 * `loadConfig` is a pure function of its input: it never reads `process.env` itself,
 * so tests can pass any environment and the composition root (server.ts) decides
 * where configuration comes from. The result is deeply frozen.
 */

const booleanString = z
  .enum(["true", "false", "1", "0"])
  .transform((value) => value === "true" || value === "1");

const commaSeparatedOrigins = z
  .string()
  .transform((value) =>
    value
      .split(",")
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  )
  .pipe(
    z.array(
      z
        .url({ protocol: /^https?$/ })
        // Zod 4 runs refinements even after the url check fails, so guard the parse.
        .refine((origin) => URL.canParse(origin) && new URL(origin).origin === origin, {
          error: "CORS origins must be bare origins without paths (e.g. https://app.example.com)",
        }),
    ),
  );

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).optional(),

  MONGODB_URI: z
    .string()
    .regex(/^mongodb(\+srv)?:\/\//, "MONGODB_URI must start with mongodb:// or mongodb+srv://"),
  MONGODB_AUTO_INDEX: booleanString.optional(),

  REDIS_URL: z.string().regex(/^rediss?:\/\//, "REDIS_URL must start with redis:// or rediss://"),

  CORS_ORIGINS: commaSeparatedOrigins.default(["http://localhost:3000"]),
  /** Number of reverse-proxy hops to trust for client IPs (0 = trust none). */
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  REQUEST_BODY_LIMIT: z
    .string()
    .regex(/^\d+(b|kb|mb)$/i, "Use a size such as 100kb or 1mb")
    .default("100kb"),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),

  SENTRY_DSN: z.url().optional(),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0),

  HEALTH_CHECK_TIMEOUT_MS: z.coerce.number().int().positive().default(2_000),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
});

export type NodeEnv = z.infer<typeof envSchema>["NODE_ENV"];
export type LogLevel = NonNullable<z.infer<typeof envSchema>["LOG_LEVEL"]>;

export interface AppConfig {
  readonly env: NodeEnv;
  readonly isProduction: boolean;
  readonly http: {
    readonly host: string;
    readonly port: number;
    readonly trustProxy: number;
    readonly corsOrigins: readonly string[];
    readonly bodyLimit: string;
  };
  readonly log: { readonly level: LogLevel };
  readonly mongo: { readonly uri: string; readonly autoIndex: boolean };
  readonly redis: { readonly url: string };
  readonly rateLimit: { readonly windowMs: number; readonly max: number };
  readonly sentry: { readonly dsn: string | undefined; readonly tracesSampleRate: number };
  readonly health: { readonly checkTimeoutMs: number };
  readonly shutdown: { readonly timeoutMs: number };
}

/** Thrown at startup only. Lists invalid keys without echoing their (possibly secret) values. */
export const formatConfigError = (error: z.ZodError): string =>
  [
    "Invalid environment configuration:",
    ...error.issues.map((issue) => `  - ${issue.path.map(String).join(".")}: ${issue.message}`),
  ].join("\n");

const defaultLogLevel = (env: NodeEnv): LogLevel => {
  if (env === "test") return "silent";
  if (env === "production") return "info";
  return "debug";
};

const deepFreeze = <T>(value: T): T => {
  if (value !== null && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

export const loadConfig = (source: Readonly<Record<string, string | undefined>>): AppConfig => {
  // Treat empty strings as "unset" so `FOO=` in a .env file falls back to the default.
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ""),
  );
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    throw new Error(formatConfigError(parsed.error));
  }
  const env = parsed.data;

  return deepFreeze({
    env: env.NODE_ENV,
    isProduction: env.NODE_ENV === "production",
    http: {
      host: env.HOST,
      port: env.PORT,
      trustProxy: env.TRUST_PROXY,
      corsOrigins: env.CORS_ORIGINS,
      bodyLimit: env.REQUEST_BODY_LIMIT,
    },
    log: { level: env.LOG_LEVEL ?? defaultLogLevel(env.NODE_ENV) },
    mongo: {
      uri: env.MONGODB_URI,
      // Index builds on large collections are an operational task in production.
      autoIndex: env.MONGODB_AUTO_INDEX ?? env.NODE_ENV !== "production",
    },
    redis: { url: env.REDIS_URL },
    rateLimit: { windowMs: env.RATE_LIMIT_WINDOW_MS, max: env.RATE_LIMIT_MAX },
    sentry: { dsn: env.SENTRY_DSN, tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE },
    health: { checkTimeoutMs: env.HEALTH_CHECK_TIMEOUT_MS },
    shutdown: { timeoutMs: env.SHUTDOWN_TIMEOUT_MS },
  });
};
