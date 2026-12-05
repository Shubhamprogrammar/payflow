import * as Sentry from "@sentry/node";

/**
 * Port for reporting unexpected errors to an external tracker.
 * The HTTP error handler depends on this interface, not on Sentry, so tests can
 * inject a recording fake and Sentry stays an infrastructure detail.
 */
export interface ErrorReporter {
  readonly captureException: (
    error: unknown,
    context: { readonly requestId?: string; readonly route?: string },
  ) => void;
}

export const noopErrorReporter: ErrorReporter = {
  captureException: () => undefined,
};

export const createSentryErrorReporter = (): ErrorReporter => ({
  captureException: (error, context) => {
    if (!Sentry.isInitialized()) return;
    Sentry.withScope((scope) => {
      if (context.requestId) scope.setTag("request_id", context.requestId);
      if (context.route) scope.setTag("route", context.route);
      Sentry.captureException(error);
    });
  },
});
