import { Redis } from "ioredis";
import type { Logger } from "../observability/logger.js";

export type RedisClient = Redis;

export interface RedisOptions {
  readonly url: string;
  readonly logger: Logger;
  readonly connectionName: string;
}

/**
 * Client for request-path commands (rate limiting, caching, health).
 *
 * Commands fail fast when Redis is unavailable (no offline queue, one retry), so an
 * outage surfaces as an error instead of HTTP requests hanging indefinitely.
 *
 * BullMQ workers need different settings (`maxRetriesPerRequest: null`) and will get
 * their own connections when queues are introduced.
 */
export const connectRedis = async (options: RedisOptions): Promise<RedisClient> => {
  const client = new Redis(options.url, {
    connectionName: options.connectionName,
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
  });

  client.on("error", (error: unknown) => {
    options.logger.error({ err: error }, "Redis client error");
  });
  client.on("reconnecting", () => {
    options.logger.warn("Redis reconnecting");
  });

  await client.connect();
  options.logger.info({ connectionName: options.connectionName }, "Redis connected");
  return client;
};

export const createRedisHealthCheck = (client: RedisClient) => async (): Promise<void> => {
  const reply: string = await client.ping();
  if (reply !== "PONG") throw new Error(`Unexpected Redis PING reply: ${reply}`);
};
