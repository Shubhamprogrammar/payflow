import type { IncomingMessage, ServerResponse } from "node:http";
import { API_PREFIX, HEADERS } from "../config/constants.js";
import { pinoHttp } from "pino-http";
import type { Logger } from "../infrastructure/observability/logger.js";

/** Strip the query string: it can carry signed tokens (e.g. download links). */
const pathOnly = (url: string | undefined): string => (url ?? "").split("?")[0] ?? "";

export const httpLogger = (logger: Logger) =>
  pinoHttp({
    logger,
    // Reuse the id assigned by requestContext so every log line correlates.
    genReqId: (_req: IncomingMessage, res: ServerResponse) => {
      const header = res.getHeader(HEADERS.REQUEST_ID);
      return typeof header === "string" ? header : "unknown";
    },
    // Probes hit every few seconds; logging them drowns real traffic. Readiness
    // failures are still visible via the probe response and orchestrator events.
    autoLogging: { ignore: (req) => pathOnly(req.url).startsWith(`${API_PREFIX}/health/`) },
    customLogLevel: (_req, res, error) => {
      if (error !== undefined || res.statusCode >= 500) return "error";
      if (res.statusCode >= 400) return "warn";
      return "info";
    },
    serializers: {
      // Minimal request/response shapes: no headers, no bodies.
      req: (req: IncomingMessage & { id?: unknown }) => ({
        id: req.id,
        method: req.method,
        path: pathOnly(req.url),
      }),
      res: (res: ServerResponse) => ({ statusCode: res.statusCode }),
    },
  });
