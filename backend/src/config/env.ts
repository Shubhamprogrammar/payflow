import { z } from "zod";

// "true"/"1" -> true, "false"/"0" -> false, anything else is an error
const booleanString = z
  .enum(["true", "false", "1", "0"])
  .transform((value) => value === "true" || value === "1");

// "http://a.com, http://b.com" -> ["http://a.com", "http://b.com"]
const corsOrigins = z
  .string()
  .transform((value) =>
    value
      .split(",")
      .map((origin) => origin.trim())
      .filter((origin) => origin !== ""),
  )
  .pipe(
    z.array(
      z
        .url({ protocol: /^https?$/ })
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

  CORS_ORIGINS: corsOrigins.default(["http://localhost:3000"]),
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  REQUEST_BODY_LIMIT: z
    .string()
    .regex(/^\d+(b|kb|mb)$/i, "Use a size such as 100kb or 1mb")
    .default("100kb"),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),

  HEALTH_CHECK_TIMEOUT_MS: z.coerce.number().int().positive().default(2_000),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
});

// reads env variables, checks them and returns one config object
export const loadConfig = (source: Record<string, string | undefined>) => {
  // empty values like "PORT=" should use the default
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && value !== "") values[key] = value;
  }

  const result = envSchema.safeParse(values);
  if (!result.success) {
    // only print the key names, never the values (they can be secrets)
    const lines = result.error.issues.map(
      (issue) => `  - ${issue.path.map(String).join(".")}: ${issue.message}`,
    );
    throw new Error(["Invalid environment configuration:", ...lines].join("\n"));
  }
  const env = result.data;

  let logLevel = env.LOG_LEVEL;
  if (!logLevel) {
    if (env.NODE_ENV === "test") logLevel = "silent";
    else if (env.NODE_ENV === "production") logLevel = "info";
    else logLevel = "debug";
  }

  return {
    env: env.NODE_ENV,
    isProduction: env.NODE_ENV === "production",
    http: {
      host: env.HOST,
      port: env.PORT,
      trustProxy: env.TRUST_PROXY,
      corsOrigins: env.CORS_ORIGINS,
      bodyLimit: env.REQUEST_BODY_LIMIT,
    },
    log: { level: logLevel },
    mongo: {
      uri: env.MONGODB_URI,
      // building indexes in production should be done by hand
      autoIndex: env.MONGODB_AUTO_INDEX ?? env.NODE_ENV !== "production",
    },
    redis: { url: env.REDIS_URL },
    rateLimit: { windowMs: env.RATE_LIMIT_WINDOW_MS, max: env.RATE_LIMIT_MAX },
    health: { checkTimeoutMs: env.HEALTH_CHECK_TIMEOUT_MS },
    shutdown: { timeoutMs: env.SHUTDOWN_TIMEOUT_MS },
  };
};

export type AppConfig = ReturnType<typeof loadConfig>;
