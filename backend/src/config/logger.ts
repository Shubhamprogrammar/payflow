import { pino, type Logger } from "pino";
import type { AppConfig } from "./env.js";

export type { Logger };

// these fields are replaced with "[REDACTED]" so secrets never end up in the logs
const hiddenFields = [
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
  "*.password",
  "*.passwordHash",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.tokenHash",
  "*.currentPassword",
  "*.newPassword",
  "*.pass",
  "*.apiSecret",
  "*.api_secret",
  "*.secret",
  "*.apiKey",
  "*.keySecret",
  "*.webhookSecret",
  "*.signature",
  "*.secretKey",
  "*.clientSecret",
  "*.client_secret",
  "*.razorpay_signature",
  'req.headers["x-razorpay-signature"]',
  'req.headers["stripe-signature"]',
  "*.cardNumber",
  "*.cvv",
];

export const createLogger = (config: Pick<AppConfig, "env" | "log">): Logger => {
  // pretty colored logs only on my local machine
  const transport =
    config.env === "development"
      ? { target: "pino-pretty", options: { colorize: true, singleLine: true } }
      : undefined;

  return pino({
    level: config.log.level,
    base: { service: "payflow-backend", env: config.env },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: hiddenFields, censor: "[REDACTED]" },
    ...(transport ? { transport } : {}),
  });
};
