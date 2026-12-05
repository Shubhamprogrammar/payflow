import type { Store } from "express-rate-limit";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import type { RedisClient } from "./redis.js";

/**
 * Redis-backed rate-limit counters, shared by every backend instance. An in-memory
 * store would give each instance its own budget and reset on every deploy.
 */
export const createRedisRateLimitStore = (client: RedisClient, prefix: string): Store =>
  new RedisStore({
    prefix,
    sendCommand: (command: string, ...args: string[]) =>
      client.call(command, ...args) as Promise<RedisReply>,
  });
