// builds every index the models declare. in production the api starts with
// MONGODB_AUTO_INDEX=false (building indexes on start-up slows boots and can lock
// big collections), so run this once per deploy, before the new version starts:
//
//   npm run db:indexes                      (from source)
//   node dist/scripts/sync-indexes.js       (inside the image; render runs it as preDeployCommand)
//
// it only creates missing indexes. indexes that exist in the database but not in
// a schema are listed, never dropped: drop them by hand once you are sure.
// the unique indexes matter for money (idempotency keys, journal keys, open
// payouts), so the api must not take traffic on a database without them.
import { readdir } from "node:fs/promises";
import mongoose from "mongoose";
import { connectDB, disconnectDB } from "../config/db.js";
import { loadConfig } from "../config/env.js";
import { createLogger } from "../config/logger.js";

// importing a model file registers it on the global mongoose
const loadModels = async () => {
  const folder = new URL("../models/", import.meta.url);
  const files = (await readdir(folder)).filter((f) => /\.model\.(ts|js)$/.test(f));
  for (const file of files) await import(new URL(file, folder).href);
  return mongoose.modelNames().sort();
};

const run = async () => {
  const config = loadConfig(process.env);
  const logger = createLogger(config);
  // autoIndex off: this script builds them itself, one model at a time
  await connectDB(config.mongo.uri, false, logger);
  try {
    const names = await loadModels();
    let extra = 0;
    for (const name of names) {
      const model = mongoose.model(name);
      // creates the collection too, so transactions can write to it later
      await model.createCollection();
      await model.createIndexes();
      const diff = await model.diffIndexes();
      if (diff.toDrop.length > 0) {
        extra += diff.toDrop.length;
        logger.warn(
          { model: name, indexes: diff.toDrop },
          "Indexes in the database that no schema declares (not dropped)",
        );
      }
    }
    logger.info({ models: names.length, extraIndexes: extra }, "Indexes are in place");
  } finally {
    await disconnectDB();
  }
};

run().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
