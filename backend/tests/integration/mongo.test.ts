import { randomUUID } from "node:crypto";
import mongoose, { Schema, type Connection } from "mongoose";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  assertTransactionsSupported,
  connectMongo,
  createMongoHealthCheck,
} from "../../src/infrastructure/database/mongo.js";
import { createTransactionRunner } from "../../src/infrastructure/database/transaction.js";
import { silentLogger } from "../helpers/test-app.js";

/** Each test file gets its own database on the shared server. */
const withDatabase = (uri: string, dbName: string): string => {
  const url = new URL(uri);
  url.pathname = `/${dbName}`;
  return url.toString();
};

describe("MongoDB infrastructure (replica set)", () => {
  let connection: Connection;

  beforeAll(async () => {
    connection = await connectMongo({
      uri: withDatabase(inject("mongoUri"), `payflow_it_${randomUUID().slice(0, 8)}`),
      autoIndex: true,
      logger: silentLogger,
    });
  });

  afterAll(async () => {
    await connection.dropDatabase();
    await connection.close();
  });

  it("verifies the server supports transactions", async () => {
    await expect(assertTransactionsSupported(connection)).resolves.toBeUndefined();
  });

  it("reports the node as a writable primary", async () => {
    await expect(createMongoHealthCheck(connection)()).resolves.toBeUndefined();
  });

  it("enables sanitizeFilter against query-selector injection", async () => {
    const Account = connection.model(
      "SanitizeProbe",
      new Schema({ email: { type: String, required: true } }),
    );
    await Account.create({ email: "a@example.com" });
    // An attacker-controlled `{ $ne: null }` would match every account if it were
    // executed as an operator. sanitizeFilter wraps it in $eq, so it is treated as a
    // literal value, which then fails to cast to a string instead of matching.
    const attackerInput: unknown = { $ne: null };
    // Cast models raw, unvalidated input reaching the query layer.
    await expect(Account.findOne({ email: attackerInput as string })).rejects.toThrow(
      /Cast to string failed/,
    );

    // Consequence: operators built by repository code must be explicitly marked trusted.
    await expect(Account.countDocuments({ email: { $exists: true } })).rejects.toThrow(/Cast/);
    expect(await Account.countDocuments({ email: mongoose.trusted({ $exists: true }) })).toBe(1);
  });

  describe("TransactionRunner", () => {
    const counterSchema = new Schema({
      key: { type: String, required: true, unique: true },
      value: { type: Number, required: true },
    });

    it("commits all writes and returns the callback's result", async () => {
      const Counter = connection.model("CounterCommit", counterSchema);
      await Counter.init();
      const runInTransaction = createTransactionRunner(connection);

      const result = await runInTransaction(async (session) => {
        await Counter.create([{ key: "a", value: 1 }], { session });
        await Counter.create([{ key: "b", value: 2 }], { session });
        return "committed";
      });

      expect(result).toBe("committed");
      expect(await Counter.countDocuments()).toBe(2);
    });

    it("rolls back every write when the callback throws", async () => {
      const Counter = connection.model("CounterRollback", counterSchema);
      await Counter.init();
      const runInTransaction = createTransactionRunner(connection);

      await expect(
        runInTransaction(async (session) => {
          await Counter.create([{ key: "x", value: 1 }], { session });
          throw new Error("business rule violated");
        }),
      ).rejects.toThrow("business rule violated");

      expect(await Counter.countDocuments()).toBe(0);
    });

    it("rolls back when a unique index rejects a duplicate mid-transaction", async () => {
      const Counter = connection.model("CounterUnique", counterSchema);
      await Counter.init();
      const runInTransaction = createTransactionRunner(connection);

      await expect(
        runInTransaction(async (session) => {
          await Counter.create([{ key: "dup", value: 1 }], { session });
          await Counter.create([{ key: "dup", value: 2 }], { session });
        }),
      ).rejects.toMatchObject({ code: 11000 });

      expect(await Counter.countDocuments()).toBe(0);
    });

    it("retries write conflicts so concurrent transactions both apply", async () => {
      const Counter = connection.model("CounterConcurrent", counterSchema);
      await Counter.init();
      await Counter.create({ key: "shared", value: 0 });
      const runInTransaction = createTransactionRunner(connection);

      const increment = () =>
        runInTransaction(async (session) => {
          await Counter.updateOne({ key: "shared" }, { $inc: { value: 1 } }, { session });
        });

      await Promise.all(Array.from({ length: 10 }, increment));

      const counter = await Counter.findOne({ key: "shared" }).lean();
      expect(counter?.value).toBe(10);
    });
  });
});
