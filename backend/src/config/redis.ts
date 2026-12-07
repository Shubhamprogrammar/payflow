import { Redis } from "ioredis";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import type { Logger } from "./logger.js";

export const connectRedis = async (url: string, logger: Logger, name = "payflow-api") => {
  const redis = new Redis(url, {
    connectionName: name,
    lazyConnect: true,
    // fail fast when redis is down instead of making requests wait forever
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
  });

  redis.on("error", (error: unknown) => {
    logger.error({ err: error }, "Redis client error");
  });
  redis.on("reconnecting", () => {
    logger.warn("Redis reconnecting");
  });

  await redis.connect();
  logger.info({ connectionName: name }, "Redis connected");
  return redis;
};

// used by /health/ready
export const checkRedisHealth = async (redis: Redis) => {
  const reply: string = await redis.ping();
  if (reply !== "PONG") throw new Error(`Unexpected Redis PING reply: ${reply}`);
};

// saves rate limit counters in redis so all servers share the same limit
export const createRateLimitStore = (redis: Redis, prefix: string) =>
  new RedisStore({
    prefix,
    sendCommand: (command: string, ...args: string[]) =>
      redis.call(command, ...args) as Promise<RedisReply>,
  });

// bullmq needs its own connections: workers wait on blocking commands, so
// requests must never time out (maxRetriesPerRequest: null). do not reuse the
// fail-fast client above for queues.
export const createQueueConnection = (url: string, name: string) =>
  new Redis(url, { connectionName: name, maxRetriesPerRequest: null });
