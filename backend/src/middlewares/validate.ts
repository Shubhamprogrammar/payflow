import type { Request, RequestHandler, Response } from "express";
import type { z } from "zod";
import { appErrors } from "../utils/errors.js";

/**
 * Type-safe request validation.
 *
 * `validated(schemas, handler)` parses body/query/params with Zod and passes the
 * *parsed* values to the handler. Handlers never read `req.body` directly, which
 * also enforces mass-assignment protection: Zod objects strip unknown keys, so only
 * declared fields ever reach a use case.
 */
export interface RequestSchemas {
  readonly body?: z.ZodType;
  readonly query?: z.ZodType;
  readonly params?: z.ZodType;
}

type Parsed<S extends RequestSchemas, K extends keyof RequestSchemas> = S[K] extends z.ZodType
  ? z.output<S[K]>
  : undefined;

export interface ValidatedInput<S extends RequestSchemas> {
  readonly body: Parsed<S, "body">;
  readonly query: Parsed<S, "query">;
  readonly params: Parsed<S, "params">;
}

const toDetails = (location: string, error: z.ZodError) =>
  error.issues.map((issue) => ({
    path: [location, ...issue.path.map(String)].join("."),
    message: issue.message,
  }));

const parsePart = (
  location: keyof RequestSchemas,
  schema: z.ZodType | undefined,
  value: unknown,
): { ok: true; value: unknown } | { ok: false; details: ReturnType<typeof toDetails> } => {
  if (!schema) return { ok: true, value: undefined };
  const result = schema.safeParse(value);
  return result.success
    ? { ok: true, value: result.data }
    : { ok: false, details: toDetails(location, result.error) };
};

export const validated =
  <S extends RequestSchemas>(
    schemas: S,
    handler: (input: ValidatedInput<S>, req: Request, res: Response) => Promise<void> | void,
  ): RequestHandler =>
  async (req, res) => {
    const body = parsePart("body", schemas.body, req.body);
    const query = parsePart("query", schemas.query, req.query);
    const params = parsePart("params", schemas.params, req.params);

    const details = [body, query, params].flatMap((part) => (part.ok ? [] : part.details));
    if (details.length > 0) throw appErrors.validation(details);

    // Every part parsed successfully, so each `.value` matches its schema's output type.
    const input = {
      body: body.ok ? body.value : undefined,
      query: query.ok ? query.value : undefined,
      params: params.ok ? params.value : undefined,
    } as ValidatedInput<S>;

    await handler(input, req, res);
  };
