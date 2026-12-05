import type { ClientSession, Connection } from "mongoose";

/**
 * Runs `work` inside a MongoDB multi-document transaction and returns its result.
 *
 * Use cases receive a TransactionRunner as a dependency instead of touching
 * Mongoose directly, which keeps them testable and makes transaction boundaries
 * explicit in the application layer.
 *
 * Rules for `work`:
 *  - Pass `session` to every read and write inside the transaction.
 *  - Await every operation (an un-awaited write escapes the transaction).
 *  - NEVER call an external API (payment providers, email, etc.) inside `work`.
 *    The callback may be retried on TransientTransactionError, which would repeat
 *    the external side effect. Record intent here and act on it outside (outbox).
 */
export type TransactionRunner = <T>(work: (session: ClientSession) => Promise<T>) => Promise<T>;

export const createTransactionRunner =
  (connection: Connection): TransactionRunner =>
  (work) =>
    // Mongoose's helper wraps the driver's withTransaction (which retries transient
    // errors and unknown commit results) and resets document state between retries.
    connection.transaction(work, {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
      readPreference: "primary",
    });
