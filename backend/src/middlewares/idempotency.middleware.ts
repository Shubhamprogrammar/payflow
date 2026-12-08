import type { NextFunction, Request, Response } from "express";
import { HEADERS } from "../config/constants.js";
import type { AppConfig } from "../config/env.js";
import type { Logger } from "../config/logger.js";
import {
  completeIdempotencyKey,
  hashRequest,
  releaseIdempotencyKey,
  reserveIdempotencyKey,
} from "../services/idempotency.service.js";
import { conflict, createAppError, validationError } from "../utils/errors.js";
import { idempotencyKeySchema } from "../utils/validation.js";
import { getAuth } from "./auth.middleware.js";

// answers that may change if the same request is sent again: not stored, so a
// retry with the same key really runs again (409 = "busy, try later", 429 = rate
// limit, 5xx = our or the provider's trouble)
const isFinalAnswer = (status: number) => status < 500 && status !== 409 && status !== 429;

// makes a POST safe to retry: the same Idempotency-Key never runs the operation twice.
// mount after requireAuth (keys belong to a user).
// answers are kept in the database for a day; a stripe client secret must not be.
// a replay then gets null, and the browser starts again with a new key, which
// fetches a fresh secret for the same payment intent.
const withoutSecrets = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value ?? null, (key, v: unknown) => (key === "clientSecret" ? null : v)),
  );

export const idempotency =
  (scope: string, deps: { config: AppConfig; logger: Logger }, options = { required: false }) =>
  async (req: Request, res: Response, next: NextFunction) => {
    const header = req.get(HEADERS.IDEMPOTENCY_KEY);
    if (header === undefined) {
      if (options.required) {
        throw validationError([
          { path: "headers.idempotency-key", message: "Idempotency-Key header is required" },
        ]);
      }
      next();
      return;
    }
    const key = idempotencyKeySchema.safeParse(header);
    if (!key.success) {
      throw validationError(
        key.error.issues.map((issue) => ({
          path: "headers.idempotency-key",
          message: issue.message,
        })),
      );
    }

    const reservation = await reserveIdempotencyKey({
      userId: getAuth(res).id,
      scope,
      key: key.data,
      requestHash: hashRequest({ params: req.params, body: req.body as unknown }),
      ttlHours: deps.config.idempotency.ttlHours,
    });

    if (reservation.kind === "conflict") {
      throw createAppError(
        "IDEMPOTENCY_CONFLICT",
        "This Idempotency-Key was already used with a different request",
      );
    }
    if (reservation.kind === "busy") {
      throw conflict("A request with this Idempotency-Key is still running, try again shortly");
    }
    if (reservation.kind === "replay") {
      res.set("Idempotent-Replayed", "true");
      res.status(reservation.status).json(reservation.body);
      return;
    }

    // save the answer BEFORE sending it, so a retry that arrives right after
    // the response already finds it
    const { recordId } = reservation;
    let sent = false;
    const json = res.json.bind(res);
    res.json = (value: unknown) => {
      sent = true;
      const save = isFinalAnswer(res.statusCode)
        ? completeIdempotencyKey(recordId, res.statusCode, withoutSecrets(value))
        : releaseIdempotencyKey(recordId);
      save
        .catch((error: unknown) => {
          deps.logger.error({ err: error, scope }, "Could not save the idempotency record");
        })
        .finally(() => json(value));
      return res;
    };
    // the connection closed with no answer at all: free the key
    res.once("close", () => {
      if (!sent) {
        releaseIdempotencyKey(recordId).catch((error: unknown) => {
          deps.logger.error({ err: error, scope }, "Could not release the idempotency record");
        });
      }
    });
    next();
  };
