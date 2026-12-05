/**
 * Sentry must initialise before any other module is imported so its
 * instrumentation can hook into Node's module loading. This file is preloaded with
 * `node --import ./dist/instrument.js` (see package.json) and intentionally reads
 * process.env directly because it runs before the config module is loaded.
 *
 * When SENTRY_DSN is not set, Sentry is not initialised and reporting is a no-op.
 */
import * as Sentry from "@sentry/node";

const dsn = process.env.SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV ?? "development",
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? "0"),
    // Sentry v11 collects headers, cookies, bodies and query params by default.
    // Never send them: they may carry credentials, tokens or payment data.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: {
        request: { allow: ["user-agent", "content-type", "x-request-id"] },
        response: false,
      },
      httpBodies: [],
      urlQueryParams: false,
    },
    beforeSend: (event) => {
      if (event.request) {
        delete event.request.cookies;
        delete event.request.data;
        if (event.request.headers) {
          delete event.request.headers.authorization;
          delete event.request.headers.cookie;
        }
      }
      return event;
    },
  });
}
