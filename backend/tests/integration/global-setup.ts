import { MongoMemoryReplSet } from "mongodb-memory-server";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    mongoUri: string;
    redisUrl: string | undefined;
  }
}

/**
 * Provides a MongoDB *replica set* to integration tests (transactions need one).
 *
 *  - TEST_MONGODB_URI set   → use that server (e.g. the docker compose `mongo` service).
 *  - otherwise              → start an in-process single-node replica set via
 *                              mongodb-memory-server (downloads mongod on first run).
 *
 * Redis tests run against TEST_REDIS_URL (docker compose `redis`, or a CI service).
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const redisUrl = process.env.TEST_REDIS_URL;
  project.provide("redisUrl", redisUrl);

  const externalUri = process.env.TEST_MONGODB_URI;
  if (externalUri) {
    project.provide("mongoUri", externalUri);
    return () => Promise.resolve();
  }

  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  project.provide("mongoUri", replSet.getUri());
  return async () => {
    await replSet.stop();
  };
}
