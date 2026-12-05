import { pino, type Logger } from "pino";
import type { AppConfig } from "../../config/env.js";

export type { Logger };

/**
 * Paths that must never reach log storage. Pino replaces them with "[REDACTED]".
 * `*.x` matches one level deep, which covers request bodies and our structured fields.
 */
export const REDACTED_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
  "*.password",
  "*.passwordHash",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.secret",
  "*.apiKey",
  "*.keySecret",
  "*.webhookSecret",
  "*.cardNumber",
  "*.cvv",
] as const;

export const createLogger = (config: Pick<AppConfig, "env" | "log">): Logger =>
  pino({
    level: config.log.level,
    base: { service: "payflow-backend", env: config.env },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: [...REDACTED_PATHS], censor: "[REDACTED]" },
    // pino-pretty is a dev dependency: only used for local development.
    ...(config.env === "development"
      ? { transport: { target: "pino-pretty", options: { colorize: true, singleLine: true } } }
      : {}),
  });
