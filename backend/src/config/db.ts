import mongoose, { type ClientSession } from "mongoose";
import type { Logger } from "./logger.js";

// turns { $ne: null } from user input into a plain value, stops NoSQL injection
mongoose.set("sanitizeFilter", true);

export const connectDB = async (uri: string, autoIndex: boolean, logger?: Logger) => {
  mongoose.connection.on("disconnected", () => logger?.warn("MongoDB disconnected"));
  mongoose.connection.on("reconnected", () => logger?.info("MongoDB reconnected"));
  mongoose.connection.on("error", (error: unknown) => {
    logger?.error({ err: error }, "MongoDB connection error");
  });

  await mongoose.connect(uri, {
    autoIndex,
    serverSelectionTimeoutMS: 10_000,
    maxPoolSize: 20,
    retryWrites: true,
    writeConcern: { w: "majority" },
    readPreference: "primary",
  });

  // transactions only work on a replica set, so stop here if it is a standalone server
  await checkReplicaSet();

  logger?.info({ db: mongoose.connection.name }, "MongoDB connected (replica set verified)");
  return mongoose.connection;
};

export const disconnectDB = async () => {
  await mongoose.disconnect();
};

const runHello = async () => {
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB connection is not open");
  return (await db.admin().command({ hello: 1 })) as {
    setName?: string;
    msg?: string;
    isWritablePrimary?: boolean;
  };
};

export const checkReplicaSet = async () => {
  const hello = await runHello();
  const isReplicaSet = typeof hello.setName === "string";
  const isMongos = hello.msg === "isdbgrid";
  if (!isReplicaSet && !isMongos) {
    throw new Error(
      "MongoDB is running as a standalone server. PayFlow requires a replica set " +
        "(transactions). Use `docker compose up mongo` or MongoDB Atlas.",
    );
  }
};

// used by /health/ready
export const checkMongoHealth = async () => {
  const hello = await runHello();
  if (hello.isWritablePrimary !== true) throw new Error("MongoDB node is not a writable primary");
};

// runs all the writes inside work() together, if one fails everything is rolled back.
// pass `session` to every query inside, and never call outside APIs (payments, email)
// from here because mongoose can retry the whole function.
export const runInTransaction = <T>(work: (session: ClientSession) => Promise<T>) =>
  mongoose.connection.transaction(work, {
    readConcern: { level: "snapshot" },
    writeConcern: { w: "majority" },
    readPreference: "primary",
  });
