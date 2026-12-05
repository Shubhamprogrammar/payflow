import { describe, expect, it } from "vitest";
import { createShutdown } from "../../src/infrastructure/http/server-lifecycle.js";
import { silentLogger } from "../helpers/test-app.js";

describe("createShutdown", () => {
  it("drains, runs steps in order once, and exits with 0", async () => {
    const events: string[] = [];
    const exits: number[] = [];
    const shutdown = createShutdown({
      logger: silentLogger,
      timeoutMs: 1_000,
      onDraining: () => events.push("draining"),
      exit: (code) => exits.push(code),
      steps: [
        { name: "http", run: () => Promise.resolve(void events.push("http")) },
        { name: "db", run: () => Promise.resolve(void events.push("db")) },
      ],
    });

    await Promise.all([shutdown("SIGTERM"), shutdown("SIGINT")]);

    expect(events).toEqual(["draining", "http", "db"]);
    expect(exits).toEqual([0]);
  });

  it("continues past a failing step and exits non-zero", async () => {
    const events: string[] = [];
    const exits: number[] = [];
    const shutdown = createShutdown({
      logger: silentLogger,
      timeoutMs: 1_000,
      onDraining: () => undefined,
      exit: (code) => exits.push(code),
      steps: [
        { name: "http", run: () => Promise.reject(new Error("close failed")) },
        { name: "db", run: () => Promise.resolve(void events.push("db")) },
      ],
    });

    await shutdown("SIGTERM");

    expect(events).toEqual(["db"]);
    expect(exits).toEqual([1]);
  });
});
