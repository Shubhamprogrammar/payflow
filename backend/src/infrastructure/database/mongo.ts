import mongoose, { type Connection } from "mongoose";
import type { Logger } from "../observability/logger.js";

export interface MongoOptions {
  readonly uri: string;
  readonly autoIndex: boolean;
  readonly logger: Logger;
  readonly serverSelectionTimeoutMs?: number;
}

/**
 * Asserts that the server is a replica-set member (or mongos). Multi-document
 * transactions — which every financial mutation in PayFlow relies on — are not
 * available on a standalone mongod, so we refuse to start rather than fail later.
 */
export const assertTransactionsSupported = async (connection: Connection): Promise<void> => {
  const hello = (await connection.db?.admin().command({ hello: 1 })) as
    { setName?: string; msg?: string } | undefined;
  if (!hello) throw new Error("MongoDB connection is not open");
  const isReplicaSetMember = typeof hello.setName === "string";
  const isMongos = hello.msg === "isdbgrid";
  if (!isReplicaSetMember && !isMongos) {
    throw new Error(
      "MongoDB is running as a standalone server. PayFlow requires a replica set " +
        "(transactions). Use `docker compose up mongo` or MongoDB Atlas.",
    );
  }
};

/**
 * Opens a dedicated Mongoose connection (not the global default connection), so the
 * composition root owns its lifecycle and models are registered explicitly on it.
 */
export const connectMongo = async (options: MongoOptions): Promise<Connection> => {
  const { logger } = options;
  const connection = mongoose.createConnection(options.uri, {
    autoIndex: options.autoIndex,
    // Wrap `$`-prefixed keys in filters with $eq: defence against query-selector injection.
    sanitizeFilter: true,
    serverSelectionTimeoutMS: options.serverSelectionTimeoutMs ?? 10_000,
    maxPoolSize: 20,
    retryWrites: true,
    writeConcern: { w: "majority" },
    readPreference: "primary",
  });

  connection.on("disconnected", () => {
    logger.warn("MongoDB disconnected");
  });
  connection.on("reconnected", () => {
    logger.info("MongoDB reconnected");
  });
  connection.on("error", (error: unknown) => {
    logger.error({ err: error }, "MongoDB connection error");
  });

  await connection.asPromise();
  await assertTransactionsSupported(connection);
  logger.info({ db: connection.name }, "MongoDB connected (replica set verified)");
  return connection;
};

/** Health check: the node must answer and be able to accept writes. */
export const createMongoHealthCheck = (connection: Connection) => async (): Promise<void> => {
  const hello = (await connection.db?.admin().command({ hello: 1 })) as
    { isWritablePrimary?: boolean } | undefined;
  if (!hello) throw new Error("MongoDB connection is not open");
  if (hello.isWritablePrimary !== true) throw new Error("MongoDB node is not a writable primary");
};
