// Typed per-request state carried on `res.locals`.
declare global {
  namespace Express {
    interface Locals {
      /** Correlation id for logs, error responses and downstream calls. */
      requestId: string;
    }
  }
}

export {};
