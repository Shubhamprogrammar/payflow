import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { RequestHandler } from "express";
import { pinoHttp } from "pino-http";
import { API_PREFIX, HEADERS } from "../config/constants.js";
import type { Logger } from "../config/logger.js";

// only short ids with safe characters are accepted from the client
const SAFE_ID = /^[A-Za-z0-9._-]{8,128}$/;

// gives every request an id so we can find all its logs later
export const requestId =
  (generateId: () => string = randomUUID): RequestHandler =>
  (req, res, next) => {
    const incoming = req.get(HEADERS.REQUEST_ID);
    const id = incoming !== undefined && SAFE_ID.test(incoming) ? incoming : generateId();
    res.locals.requestId = id;
    res.setHeader(HEADERS.REQUEST_ID, id);
    next();
  };

// removes the ?query part, it can contain tokens
const pathOnly = (url: string | undefined) => (url ?? "").split("?")[0] ?? "";

// logs one line per request (method, path, status). no headers or bodies.
export const httpLogger = (logger: Logger) =>
  pinoHttp({
    logger,
    genReqId: (_req: IncomingMessage, res: ServerResponse) => {
      const id = res.getHeader(HEADERS.REQUEST_ID);
      return typeof id === "string" ? id : "unknown";
    },
    // health checks are called every few seconds, don't fill the logs with them
    autoLogging: { ignore: (req) => pathOnly(req.url).startsWith(`${API_PREFIX}/health/`) },
    customLogLevel: (_req, res, error) => {
      if (error !== undefined || res.statusCode >= 500) return "error";
      if (res.statusCode >= 400) return "warn";
      return "info";
    },
    serializers: {
      req: (req: IncomingMessage & { id?: unknown }) => ({
        id: req.id,
        method: req.method,
        path: pathOnly(req.url),
      }),
      res: (res: ServerResponse) => ({ statusCode: res.statusCode }),
    },
  });
