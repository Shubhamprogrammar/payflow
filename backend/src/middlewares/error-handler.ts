import type { ApiErrorBody, ApiFailure } from "../types/api.js";
import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import type { ErrorReporter } from "../infrastructure/observability/error-reporter.js";
import type { Logger } from "../infrastructure/observability/logger.js";
import { appErrors, createAppError, isAppError, type AppError } from "../utils/errors.js";

/** Shape of errors raised by Express's body parsers (http-errors). */
interface BodyParserError {
  readonly type: string;
  readonly status?: number;
}

const isBodyParserError = (error: unknown): error is BodyParserError =>
  typeof error === "object" &&
  error !== null &&
  typeof (error as { type?: unknown }).type === "string";

/**
 * Converts any thrown value into an AppError. Only AppErrors (and well-known
 * framework errors) carry their message to the client; everything else becomes a
 * generic INTERNAL_ERROR so internals never leak.
 */
export const normalizeError = (error: unknown): { appError: AppError; unexpected: boolean } => {
  if (isAppError(error)) return { appError: error, unexpected: error.statusCode >= 500 };

  if (error instanceof ZodError) {
    return {
      appError: appErrors.validation(
        error.issues.map((issue) => ({
          path: issue.path.map(String).join("."),
          message: issue.message,
        })),
      ),
      unexpected: false,
    };
  }

  if (isBodyParserError(error)) {
    switch (error.type) {
      case "entity.too.large":
        return {
          appError: createAppError({
            code: "PAYLOAD_TOO_LARGE",
            message: "Request body too large",
          }),
          unexpected: false,
        };
      case "entity.parse.failed":
        return { appError: appErrors.badRequest("Malformed JSON body"), unexpected: false };
      case "encoding.unsupported":
      case "charset.unsupported":
        return {
          appError: createAppError({
            code: "UNSUPPORTED_MEDIA_TYPE",
            message: "Unsupported body encoding",
          }),
          unexpected: false,
        };
      default:
        break;
    }
  }

  return {
    appError: createAppError({
      code: "INTERNAL_ERROR",
      message: "An unexpected error occurred",
      cause: error,
    }),
    unexpected: true,
  };
};

export const notFoundHandler = (): RequestHandler => (req, _res, next) => {
  next(appErrors.notFound(`Route ${req.method} ${req.path} not found`));
};

export const errorHandler =
  (dependencies: { logger: Logger; errorReporter: ErrorReporter }): ErrorRequestHandler =>
  (error: unknown, req, res, next) => {
    // If streaming already started we cannot send an envelope; let Express abort the socket.
    if (res.headersSent) {
      next(error);
      return;
    }

    const requestId = res.locals.requestId;
    const { appError, unexpected } = normalizeError(error);

    if (unexpected) {
      dependencies.logger.error(
        { err: error, requestId, method: req.method, path: req.path },
        "Unhandled error while processing request",
      );
      dependencies.errorReporter.captureException(error, { requestId, route: req.path });
    }

    const body: ApiErrorBody = {
      code: appError.code,
      message: appError.message,
      requestId,
      ...(appError.details ? { details: appError.details } : {}),
    };
    const payload: ApiFailure = { success: false, error: body };
    res.status(appError.statusCode).json(payload);
  };
