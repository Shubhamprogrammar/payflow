import type { Server } from "node:http";
import type { Express } from "express";
import type { Logger } from "../observability/logger.js";

export const startHttpServer = (app: Express, host: string, port: number): Promise<Server> =>
  new Promise((resolve, reject) => {
    const server = app.listen(port, host);
    server.once("listening", () => {
      resolve(server);
    });
    server.once("error", reject);
  });

export const closeHttpServer = (server: Server): Promise<void> =>
  new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
    // Drop idle keep-alive sockets immediately; in-flight requests are allowed to finish.
    server.closeIdleConnections();
  });

export interface ShutdownStep {
  readonly name: string;
  readonly run: () => Promise<void>;
}

/**
 * Builds an idempotent graceful-shutdown routine:
 *  1. mark the instance as draining (readiness turns 503 so the LB stops routing),
 *  2. run each step in order (stop HTTP, then close Redis/Mongo),
 *  3. exit; force-exit if the whole sequence exceeds `timeoutMs`.
 */
export const createShutdown = (dependencies: {
  readonly logger: Logger;
  readonly timeoutMs: number;
  readonly steps: readonly ShutdownStep[];
  readonly onDraining: () => void;
  readonly exit: (code: number) => void;
}) => {
  let started = false;

  return async (reason: string, exitCode = 0): Promise<void> => {
    if (started) return;
    started = true;
    const { logger } = dependencies;
    logger.info({ reason }, "Graceful shutdown started");
    dependencies.onDraining();

    const forceExit = setTimeout(() => {
      logger.fatal({ timeoutMs: dependencies.timeoutMs }, "Shutdown timed out; forcing exit");
      dependencies.exit(1);
    }, dependencies.timeoutMs);
    forceExit.unref();

    let finalCode = exitCode;
    for (const step of dependencies.steps) {
      try {
        await step.run();
        logger.info({ step: step.name }, "Shutdown step completed");
      } catch (error) {
        finalCode = 1;
        logger.error({ err: error, step: step.name }, "Shutdown step failed");
      }
    }

    clearTimeout(forceExit);
    logger.info({ exitCode: finalCode }, "Shutdown complete");
    dependencies.exit(finalCode);
  };
};
