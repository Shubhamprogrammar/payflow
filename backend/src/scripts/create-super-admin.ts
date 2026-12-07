// creates the first super admin, or promotes an existing user.
// the api can never make a super admin (sign-ups are always customers), so this
// runs on the server by someone who has the database credentials.
//
//   SUPER_ADMIN_EMAIL=... SUPER_ADMIN_NAME=... SUPER_ADMIN_PASSWORD=... npm run create-super-admin
import { connectDB, disconnectDB } from "../config/db.js";
import { loadConfig } from "../config/env.js";
import { createLogger } from "../config/logger.js";
import { User } from "../models/user.model.js";
import { recordAudit } from "../services/audit.service.js";
import { emailSchema, hashPassword, passwordSchema } from "../services/auth.service.js";

const run = async () => {
  const config = loadConfig(process.env);
  const logger = createLogger(config);

  const email = emailSchema.parse(process.env.SUPER_ADMIN_EMAIL);
  const name = process.env.SUPER_ADMIN_NAME ?? "Super Admin";
  const password = process.env.SUPER_ADMIN_PASSWORD;

  await connectDB(config.mongo.uri, config.mongo.autoIndex, logger);
  try {
    const existing = await User.findOne({ email });
    const now = new Date();

    if (existing) {
      // promote, keep their password
      await User.updateOne(
        { _id: existing._id },
        {
          $set: {
            role: "SUPER_ADMIN",
            status: "ACTIVE",
            emailVerifiedAt: existing.emailVerifiedAt ?? now,
          },
        },
      );
      await recordAudit({
        actorId: null,
        action: "user.super_admin_bootstrap",
        targetType: "User",
        targetId: existing._id.toString(),
        metadata: { from: existing.role, via: "cli" },
      });
      logger.info({ email }, "Existing user promoted to SUPER_ADMIN");
      return;
    }

    const validPassword = passwordSchema.parse(password);
    const user = await User.create({
      email,
      name,
      passwordHash: await hashPassword(validPassword),
      role: "SUPER_ADMIN",
      emailVerifiedAt: now,
    });
    await recordAudit({
      actorId: null,
      action: "user.super_admin_bootstrap",
      targetType: "User",
      targetId: user._id.toString(),
      metadata: { via: "cli" },
    });
    logger.info({ email }, "SUPER_ADMIN created");
  } finally {
    await disconnectDB();
  }
};

run().catch((error: unknown) => {
  console.error("create-super-admin failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
