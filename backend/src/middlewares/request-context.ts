import { randomUUID } from "node:crypto";
import { HEADERS } from "../config/constants.js";
import type { RequestHandler } from "express";

/** Accept a caller-supplied id only if it is short and log-safe; otherwise mint one. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

export const resolveRequestId = (incoming: string | undefined, generate: () => string): string =>
  incoming !== undefined && SAFE_REQUEST_ID.test(incoming) ? incoming : generate();

export const requestContext =
  (generateId: () => string = randomUUID): RequestHandler =>
  (req, res, next) => {
    const requestId = resolveRequestId(req.get(HEADERS.REQUEST_ID), generateId);
    res.locals.requestId = requestId;
    res.setHeader(HEADERS.REQUEST_ID, requestId);
    next();
  };
