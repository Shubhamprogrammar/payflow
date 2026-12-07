import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { IdempotencyRecord } from "../models/idempotency-record.model.js";
import { isDuplicateKeyError } from "../utils/errors.js";

// Idempotency-Key handling, stored in mongodb (never in memory, so it works
// across instances and restarts):
// - first request with a key: reserves it (unique index = atomic) and runs
// - same key, same request, finished: gets the stored answer again, nothing runs
// - same key, same request, still running: 409, try again shortly
// - same key, different request: IDEMPOTENCY_CONFLICT
// - if the server died mid-request, the key can be taken over after the lock

// longer than any request may run (server.requestTimeout is 30s)
export const IDEMPOTENCY_LOCK_MS = 60_000;

// same json for the same data, whatever the key order
export const stableStringify = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  // JSON.stringify(undefined) gives undefined, not a string
  return value === undefined ? "null" : JSON.stringify(value);
};

export const hashRequest = (value: unknown) =>
  createHash("sha256").update(stableStringify(value)).digest("hex");

export type Reservation =
  | { kind: "run"; recordId: string }
  | { kind: "replay"; status: number; body: unknown }
  | { kind: "busy" }
  | { kind: "conflict" };

interface ReserveInput {
  userId: string;
  scope: string;
  key: string;
  requestHash: string;
  ttlHours: number;
}

export const reserveIdempotencyKey = async (input: ReserveInput): Promise<Reservation> => {
  const now = new Date();
  const lockedUntil = new Date(now.getTime() + IDEMPOTENCY_LOCK_MS);
  // twice: the record may expire between our failed insert and our read
  for (let round = 0; round < 2; round += 1) {
    try {
      const record = await IdempotencyRecord.create({
        ...input,
        status: "IN_PROGRESS",
        lockedUntil,
        expiresAt: new Date(now.getTime() + input.ttlHours * 3_600_000),
      });
      return { kind: "run", recordId: record._id.toString() };
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }

    const existing = await IdempotencyRecord.findOne({
      userId: input.userId,
      scope: input.scope,
      key: input.key,
    });
    if (!existing) continue;
    if (existing.requestHash !== input.requestHash) return { kind: "conflict" };
    if (existing.status === "COMPLETED") {
      return {
        kind: "replay",
        status: existing.responseStatus ?? 200,
        body: existing.responseBody,
      };
    }
    // still running, unless its owner died (lock ran out): then take it over.
    // the operations behind keys are safe to run again, so this is safe.
    const taken = await IdempotencyRecord.findOneAndUpdate(
      {
        _id: existing._id,
        status: "IN_PROGRESS",
        lockedUntil: mongoose.trusted({ $lte: now }),
      },
      { $set: { lockedUntil } },
      { returnDocument: "after" },
    );
    return taken ? { kind: "run", recordId: taken._id.toString() } : { kind: "busy" };
  }
  return { kind: "busy" };
};

export const completeIdempotencyKey = (recordId: string, status: number, body: unknown) =>
  IdempotencyRecord.updateOne(
    { _id: recordId, status: "IN_PROGRESS" },
    {
      $set: {
        status: "COMPLETED",
        responseStatus: status,
        responseBody: body,
        completedAt: new Date(),
      },
    },
  );

// the request failed in a way worth retrying: forget the key so the same key works again
export const releaseIdempotencyKey = (recordId: string) =>
  IdempotencyRecord.deleteOne({ _id: recordId, status: "IN_PROGRESS" });
