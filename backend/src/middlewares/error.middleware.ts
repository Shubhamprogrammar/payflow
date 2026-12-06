import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import type { Logger } from "../config/logger.js";
import type { ApiErrorBody } from "../types/api.js";
import {
  badRequest,
  createAppError,
  isAppError,
  notFound,
  validationError,
  type AppError,
} from "../utils/errors.js";

// for any url that no route handled
export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(notFound(`Route ${req.method} ${req.path} not found`));
};

// turns any thrown error into an AppError.
// `unexpected` = a real bug, we log it and hide the message from the client.
export const toAppError = (error: unknown): { appError: AppError; unexpected: boolean } => {
  if (isAppError(error)) {
    return { appError: error, unexpected: error.statusCode >= 500 };
  }

  if (error instanceof ZodError) {
    const details = error.issues.map((issue) => ({
      path: issue.path.map(String).join("."),
      message: issue.message,
    }));
    return { appError: validationError(details), unexpected: false };
  }

  // errors from express.json()
  const type = (error as { type?: unknown } | null)?.type;
  if (type === "entity.too.large") {
    return {
      appError: createAppError("PAYLOAD_TOO_LARGE", "Request body too large"),
      unexpected: false,
    };
  }
  if (type === "entity.parse.failed") {
    return { appError: badRequest("Malformed JSON body"), unexpected: false };
  }
  if (type === "encoding.unsupported" || type === "charset.unsupported") {
    return {
      appError: createAppError("UNSUPPORTED_MEDIA_TYPE", "Unsupported body encoding"),
      unexpected: false,
    };
  }

  return {
    appError: createAppError("INTERNAL_ERROR", "An unexpected error occurred", undefined, error),
    unexpected: true,
  };
};

// the one place where all errors become json responses (must be the last middleware)
export const errorHandler =
  (logger: Logger): ErrorRequestHandler =>
  (error: unknown, req, res, next) => {
    // response already started, we can't send json anymore
    if (res.headersSent) {
      next(error);
      return;
    }

    const requestId = res.locals.requestId;
    const { appError, unexpected } = toAppError(error);

    if (unexpected) {
      logger.error(
        { err: error, requestId, method: req.method, path: req.path },
        "Unhandled error while processing request",
      );
    }

    const body: ApiErrorBody = {
      code: appError.code,
      message: appError.message,
      requestId,
      ...(appError.details ? { details: appError.details } : {}),
    };
    res.status(appError.statusCode).json({ success: false, error: body });
  };
