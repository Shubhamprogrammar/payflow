import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { errorHandler, notFoundHandler } from "../../src/middlewares/error.middleware.js";
import { requestId } from "../../src/middlewares/request.middleware.js";
import { conflict } from "../../src/utils/errors.js";
import { sendSuccess } from "../../src/utils/response.js";
import { validateRequest } from "../../src/utils/validation.js";
import { silentLogger } from "../helpers/test-app.js";

const buildApp = () => {
  const app = express();
  app.use(requestId(() => "req-fixed-0001"));
  app.use(express.json());

  app.post("/items/:itemId", (req, res) => {
    const { body, query, params } = validateRequest(req, {
      params: z.object({ itemId: z.string().regex(/^[a-f0-9]{24}$/) }),
      query: z.object({ dryRun: z.enum(["true", "false"]).default("false") }),
      body: z.object({ quantity: z.number().int().positive() }),
    });
    sendSuccess(res, 200, {
      itemId: params.itemId,
      quantity: body.quantity,
      dryRun: query.dryRun,
      receivedKeys: Object.keys(body),
    });
  });
  app.get("/conflict", () => {
    throw conflict("Already exists");
  });
  app.get("/boom", async () => {
    await Promise.resolve();
    throw new Error("database password is hunter2");
  });

  app.use(notFoundHandler);
  app.use(errorHandler(silentLogger));
  return app;
};

describe("validateRequest()", () => {
  it("returns parsed input and strips unknown fields (mass assignment)", async () => {
    const response = await request(buildApp())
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
    const response = await request(buildApp())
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
    const response = await request(buildApp()).get("/conflict");
    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      success: false,
      error: { code: "CONFLICT", message: "Already exists", requestId: "req-fixed-0001" },
    });
  });

  it("hides unexpected error details from clients", async () => {
    const response = await request(buildApp()).get("/boom");
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(response.body)).not.toContain("hunter2");
    expect(response.body.error.requestId).toBe("req-fixed-0001");
  });
});
