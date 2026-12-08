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
  // proxies in front of the app (render, a load balancer: 1). required in production,
  // otherwise every client looks like the proxy and shares one rate-limit bucket
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).optional(),
  REQUEST_BODY_LIMIT: z
    .string()
    .regex(/^\d+(b|kb|mb)$/i, "Use a size such as 100kb or 1mb")
    .default("100kb"),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),

  HEALTH_CHECK_TIMEOUT_MS: z.coerce.number().int().positive().default(2_000),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),

  // auth
  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  JWT_ISSUER: z.string().default("payflow-api"),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3_600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  REFRESH_COOKIE_SAME_SITE: z.enum(["strict", "lax", "none"]).default("strict"),
  REFRESH_COOKIE_SECURE: booleanString.optional(),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 60_000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),

  // links in emails point to the frontend
  FRONTEND_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:3000"),

  // email (nodemailer smtp). without SMTP_HOST, emails are only written to the log (dev/test).
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
  SMTP_SECURE: booleanString.optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  EMAIL_FROM: z.string().default("PayFlow <no-reply@payflow.local>"),

  // file storage (cloudinary). without these, upload endpoints answer 503 (dev/test only).
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  CLOUDINARY_FOLDER: z
    .string()
    .regex(/^[a-z0-9_-]+$/i, "CLOUDINARY_FOLDER may only contain letters, digits, '-' and '_'")
    .default("payflow"),
  UPLOAD_IMAGE_MAX_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(5 * 1024 * 1024),
  // cloudinary's free plan stops raw files at 10 MB
  UPLOAD_FILE_MAX_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(10 * 1024 * 1024),
  DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(3_600).default(300),

  // checkout: how long stock and slots stay held while the customer pays
  CHECKOUT_TTL_MINUTES: z.coerce.number().int().min(5).max(60).default(15),
  // platform commission when no admin rule matches (1000 bps = 10%)
  DEFAULT_COMMISSION_BPS: z.coerce.number().int().min(0).max(5_000).default(1_000),
  // run the background job workers (bullmq) inside this api process
  RUN_WORKERS: booleanString.default(true),

  // payments (razorpay). without the keys, payment endpoints answer 503 (dev/test only).
  RAZORPAY_KEY_ID: z
    .string()
    .regex(
      /^rzp_(test|live)_[A-Za-z0-9]+$/,
      "RAZORPAY_KEY_ID must look like rzp_test_... or rzp_live_...",
    )
    .optional(),
  RAZORPAY_KEY_SECRET: z.string().min(8).optional(),
  // how long we wait for the provider; a timeout is "unknown", never "failed"
  PAYMENT_PROVIDER_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(10_000),

  // payments (stripe, phase 6). optional: without them only razorpay is used.
  STRIPE_SECRET_KEY: z
    .string()
    .regex(/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/, "STRIPE_SECRET_KEY must look like sk_test_...")
    .optional(),
  STRIPE_PUBLISHABLE_KEY: z
    .string()
    .regex(/^pk_(test|live)_[A-Za-z0-9]+$/, "STRIPE_PUBLISHABLE_KEY must look like pk_test_...")
    .optional(),
  // provider health: after this many "no answer" calls in a row a provider gets no
  // new payments for the cooldown (a circuit breaker)
  PROVIDER_FAILURE_THRESHOLD: z.coerce.number().int().min(1).max(100).default(5),
  PROVIDER_COOLDOWN_SECONDS: z.coerce.number().int().min(5).max(3_600).default(60),
  // how long an Idempotency-Key and its stored response are kept
  IDEMPOTENCY_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),

  // webhooks (phase 7): the secrets set in each provider's dashboard. without one,
  // that provider's webhook endpoint answers 503 (reconcile still works).
  RAZORPAY_WEBHOOK_SECRET: z.string().min(8).max(256).optional(),
  STRIPE_WEBHOOK_SECRET: z
    .string()
    .regex(/^whsec_[A-Za-z0-9]+$/, "STRIPE_WEBHOOK_SECRET must look like whsec_...")
    .optional(),
  // customers can ask for a refund this many days after paying (admins any time)
  REFUND_WINDOW_DAYS: z.coerce.number().int().min(1).max(365).default(30),

  // settlements (phase 9). earnings become payable once the refund window has passed.
  // SIMULATOR pays nobody for real; RAZORPAY_ROUTE needs route enabled on the
  // account and a linked account id per seller.
  SETTLEMENT_PROVIDER: z.enum(["SIMULATOR", "RAZORPAY_ROUTE"]).default("SIMULATOR"),
  // sellers with less available roll over to the next batch (paise; 50000 = 500.00)
  SETTLEMENT_MIN_PAYOUT_PAISE: z.coerce.number().int().min(100).max(100_000_000).default(50_000),
  // cron, in SETTLEMENT_TIMEZONE. default: every monday 06:00
  SETTLEMENT_SCHEDULE: z.string().trim().min(9).max(100).default("0 6 * * 1"),
  SETTLEMENT_TIMEZONE: z.string().trim().min(1).max(64).default("Asia/Kolkata"),
  // the simulator marks a processed transfer settled after this long
  SETTLEMENT_SIMULATOR_SETTLE_SECONDS: z.coerce.number().int().min(0).max(604_800).default(60),
  // reconciliation of the previous day. default: every day 02:30
  RECONCILIATION_SCHEDULE: z.string().trim().min(9).max(100).default("30 2 * * *"),

  // bookings: customers may cancel (refunded) or reschedule up to this many hours
  // before the start; sellers and admins may cancel until the end
  BOOKING_CANCEL_CUTOFF_HOURS: z.coerce.number().int().min(0).max(720).default(24),
  BOOKING_MAX_RESCHEDULES: z.coerce.number().int().min(0).max(10).default(2),
  // a confirmed booking nobody marked is completed this long after it ended
  BOOKING_AUTO_COMPLETE_HOURS: z.coerce.number().int().min(1).max(720).default(48),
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
  const isProduction = env.NODE_ENV === "production";
  const cookieSecure = env.REFRESH_COOKIE_SECURE ?? isProduction;

  // rules that depend on more than one variable
  const problems: string[] = [];
  if (isProduction && !env.SMTP_HOST) {
    problems.push("  - SMTP_HOST: is required in production (emails would never be sent)");
  }
  const cloudinaryKeys = [
    env.CLOUDINARY_CLOUD_NAME,
    env.CLOUDINARY_API_KEY,
    env.CLOUDINARY_API_SECRET,
  ];
  const cloudinarySet = cloudinaryKeys.filter(Boolean).length;
  if (cloudinarySet !== 0 && cloudinarySet !== 3) {
    problems.push(
      "  - CLOUDINARY_*: set all of CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET, or none",
    );
  }
  if (isProduction && cloudinarySet === 0) {
    problems.push("  - CLOUDINARY_CLOUD_NAME: is required in production (uploads would not work)");
  }
  if (Boolean(env.RAZORPAY_KEY_ID) !== Boolean(env.RAZORPAY_KEY_SECRET)) {
    problems.push("  - RAZORPAY_*: set both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, or neither");
  }
  if (Boolean(env.STRIPE_SECRET_KEY) !== Boolean(env.STRIPE_PUBLISHABLE_KEY)) {
    problems.push(
      "  - STRIPE_*: set both STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY, or neither",
    );
  }
  if (
    env.STRIPE_SECRET_KEY &&
    env.STRIPE_PUBLISHABLE_KEY &&
    env.STRIPE_SECRET_KEY.includes("_test_") !== env.STRIPE_PUBLISHABLE_KEY.includes("_test_")
  ) {
    problems.push("  - STRIPE_*: the secret and publishable keys must both be test or both live");
  }
  if (isProduction && !env.RAZORPAY_KEY_ID) {
    problems.push("  - RAZORPAY_KEY_ID: is required in production (nobody could pay)");
  }
  if (env.SETTLEMENT_PROVIDER === "RAZORPAY_ROUTE" && !env.RAZORPAY_KEY_ID) {
    problems.push("  - SETTLEMENT_PROVIDER: RAZORPAY_ROUTE needs the Razorpay keys");
  }
  if (env.REFRESH_COOKIE_SAME_SITE === "none" && !cookieSecure) {
    problems.push("  - REFRESH_COOKIE_SECURE: must be true when REFRESH_COOKIE_SAME_SITE=none");
  }
  // production must not run with settings meant for a laptop
  if (isProduction) {
    if (env.TRUST_PROXY === undefined) {
      problems.push(
        "  - TRUST_PROXY: set it in production (1 behind render or one load balancer, 0 if nothing is in front)",
      );
    }
    // plain http is only fine for a local smoke test of the production image
    // (docker compose); a real host must use https
    const insecure = (url: string) =>
      url.startsWith("http://") && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(url);
    if (env.CORS_ORIGINS.some(insecure)) {
      problems.push("  - CORS_ORIGINS: production origins must use https");
    }
    if (insecure(env.FRONTEND_URL)) {
      problems.push("  - FRONTEND_URL: must use https in production (emails link to it)");
    }
    if (!cookieSecure) {
      problems.push("  - REFRESH_COOKIE_SECURE: must not be false in production");
    }
  }
  if (problems.length > 0) {
    throw new Error(["Invalid environment configuration:", ...problems].join("\n"));
  }

  let logLevel = env.LOG_LEVEL;
  if (!logLevel) {
    if (env.NODE_ENV === "test") logLevel = "silent";
    else if (env.NODE_ENV === "production") logLevel = "info";
    else logLevel = "debug";
  }

  return {
    env: env.NODE_ENV,
    isProduction,
    http: {
      host: env.HOST,
      port: env.PORT,
      trustProxy: env.TRUST_PROXY ?? 0,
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
    auth: {
      jwtSecret: env.JWT_ACCESS_SECRET,
      jwtIssuer: env.JWT_ISSUER,
      accessTokenTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
      cookieSameSite: env.REFRESH_COOKIE_SAME_SITE,
      cookieSecure,
      rateLimit: { windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS, max: env.AUTH_RATE_LIMIT_MAX },
    },
    frontendUrl: env.FRONTEND_URL.replace(/\/+$/, ""),
    email: {
      from: env.EMAIL_FROM,
      smtp: env.SMTP_HOST
        ? {
            host: env.SMTP_HOST,
            port: env.SMTP_PORT,
            // port 465 uses TLS from the start, 587 upgrades with STARTTLS
            secure: env.SMTP_SECURE ?? env.SMTP_PORT === 465,
            user: env.SMTP_USER,
            pass: env.SMTP_PASS,
          }
        : undefined,
    },
    storage: {
      cloudinary:
        env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET
          ? {
              cloudName: env.CLOUDINARY_CLOUD_NAME,
              apiKey: env.CLOUDINARY_API_KEY,
              apiSecret: env.CLOUDINARY_API_SECRET,
            }
          : undefined,
      folder: env.CLOUDINARY_FOLDER,
      imageMaxBytes: env.UPLOAD_IMAGE_MAX_BYTES,
      fileMaxBytes: env.UPLOAD_FILE_MAX_BYTES,
      downloadUrlTtlSeconds: env.DOWNLOAD_URL_TTL_SECONDS,
    },
    checkout: {
      ttlMinutes: env.CHECKOUT_TTL_MINUTES,
      defaultCommissionBps: env.DEFAULT_COMMISSION_BPS,
    },
    jobs: { runWorkers: env.RUN_WORKERS },
    payments: {
      razorpay:
        env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET
          ? { keyId: env.RAZORPAY_KEY_ID, keySecret: env.RAZORPAY_KEY_SECRET }
          : undefined,
      stripe:
        env.STRIPE_SECRET_KEY && env.STRIPE_PUBLISHABLE_KEY
          ? { secretKey: env.STRIPE_SECRET_KEY, publishableKey: env.STRIPE_PUBLISHABLE_KEY }
          : undefined,
      providerTimeoutMs: env.PAYMENT_PROVIDER_TIMEOUT_MS,
      health: {
        failureThreshold: env.PROVIDER_FAILURE_THRESHOLD,
        cooldownSeconds: env.PROVIDER_COOLDOWN_SECONDS,
      },
      webhookSecrets: {
        razorpay: env.RAZORPAY_WEBHOOK_SECRET,
        stripe: env.STRIPE_WEBHOOK_SECRET,
      },
    },
    idempotency: { ttlHours: env.IDEMPOTENCY_TTL_HOURS },
    refunds: { windowDays: env.REFUND_WINDOW_DAYS },
    settlements: {
      rail: env.SETTLEMENT_PROVIDER,
      minPayoutPaise: env.SETTLEMENT_MIN_PAYOUT_PAISE,
      schedule: env.SETTLEMENT_SCHEDULE,
      timezone: env.SETTLEMENT_TIMEZONE,
      simulatorSettleSeconds: env.SETTLEMENT_SIMULATOR_SETTLE_SECONDS,
      // earnings are held while a customer can still ask for a refund
      holdDays: env.REFUND_WINDOW_DAYS,
    },
    reconciliation: { schedule: env.RECONCILIATION_SCHEDULE },
    bookings: {
      cancelCutoffHours: env.BOOKING_CANCEL_CUTOFF_HOURS,
      maxReschedules: env.BOOKING_MAX_RESCHEDULES,
      autoCompleteHours: env.BOOKING_AUTO_COMPLETE_HOURS,
    },
  };
};

export type AppConfig = ReturnType<typeof loadConfig>;
