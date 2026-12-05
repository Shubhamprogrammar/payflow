import { z } from "zod";

const originSchema = z
  .url({ protocol: /^https?$/ })
  .transform((value) => value.replace(/\/+$/, ""));

/**
 * NEXT_PUBLIC_* values are inlined at build time, so they must be referenced
 * literally (not via process.env[key]) for Next.js to substitute them.
 */
const publicApiUrl = originSchema
  .default("http://localhost:4000")
  .parse(process.env.NEXT_PUBLIC_API_URL || undefined);

export const env = {
  /** API origin used from the browser. */
  publicApiUrl,
  /** API origin used by server components; may point at a private network address. */
  serverApiUrl: originSchema.default(publicApiUrl).parse(process.env.API_URL_INTERNAL || undefined),
} as const;
