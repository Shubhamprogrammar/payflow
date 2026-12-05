import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { errorHandler, notFoundHandler } from "../../src/middlewares/error-handler.js";
import { requestContext } from "../../src/middlewares/request-context.js";
import { validated } from "../../src/middlewares/validate.js";
import { appErrors } from "../../src/utils/errors.js";
import { sendSuccess } from "../../src/utils/http-response.js";
import { recordingReporter, silentLogger } from "../helpers/test-app.js";

/** A throwaway app exercising validation and error mapping in isolation. */
const buildApp = () => {
  const reporter = recordingReporter();
  const app = express();
  app.use(requestContext(() => "req-fixed-0001"));
  app.use(express.json());

  app.post(
    "/items/:itemId",
    validated(
      {
        params: z.object({ itemId: z.string().regex(/^[a-f0-9]{24}$/) }),
        query: z.object({ dryRun: z.enum(["true", "false"]).default("false") }),
        body: z.object({ quantity: z.number().int().positive() }),
      },
      (input, _req, res) => {
        // Types flow from the schemas: input.body.quantity is a number.
        sendSuccess(res, 200, {
          itemId: input.params.itemId,
          quantity: input.body.quantity,
          dryRun: input.query.dryRun,
          receivedKeys: Object.keys(input.body),
        });
      },
    ),
  );
  app.get("/conflict", () => {
    throw appErrors.conflict("Already exists");
  });
  app.get("/boom", async () => {
    await Promise.resolve();
    throw new Error("database password is hunter2");
  });

  app.use(notFoundHandler());
  app.use(errorHandler({ logger: silentLogger, errorReporter: reporter }));
  return { app, reporter };
};

describe("validated()", () => {
  it("passes parsed input to the handler and strips unknown fields (mass assignment)", async () => {
    const { app } = buildApp();
    const response = await request(app)
      .post("/items/64b7f9c2a1b2c3d4e5f60718")
      .send({ quantity: 2, role: "SUPER_ADMIN", price: 1 });
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({
      itemId: "64b7f9c2a1b2c3d4e5f60718",
      quantity: 2,
      dryRun: "false",
      receivedKeys: ["quantity"],
    });
  });

  it("reports every invalid location in one 400 response", async () => {
    const { app } = buildApp();
    const response = await request(app)
      .post("/items/not-an-id?dryRun=maybe")
      .send({ quantity: 1.5 });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    const paths = response.body.error.details.map((detail: { path: string }) => detail.path);
    expect(paths).toEqual(
      expect.arrayContaining(["body.quantity", "query.dryRun", "params.itemId"]),
    );
  });
});

describe("errorHandler", () => {
  it("maps AppErrors to their status and message", async () => {
    const { app, reporter } = buildApp();
    const response = await request(app).get("/conflict");
    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      success: false,
      error: { code: "CONFLICT", message: "Already exists", requestId: "req-fixed-0001" },
    });
    expect(reporter.captured).toHaveLength(0);
  });

  it("hides unexpected error details from clients and reports them", async () => {
    const { app, reporter } = buildApp();
    const response = await request(app).get("/boom");
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(response.body)).not.toContain("hunter2");
    expect(reporter.captured).toHaveLength(1);
    expect(reporter.captured[0]?.requestId).toBe("req-fixed-0001");
  });
});
