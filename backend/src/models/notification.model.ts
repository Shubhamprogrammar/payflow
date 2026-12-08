import mongoose, { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { EMAIL_DELIVERY_STATUSES, NOTIFICATION_TYPES } from "../config/constants.js";

// one message to one user: shown in the app, and emailed unless the user turned
// emails off. made from an outbox event by the notification job; the unique
// index makes a re-run of the same event a no-op.
const notificationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true, immutable: true },
    title: { type: String, required: true, immutable: true },
    body: { type: String, required: true, immutable: true },
    // path in the web app, e.g. "/account/orders/<id>"
    link: { type: String, default: null, immutable: true },
    // the outbox event it came from
    sourceEventId: {
      type: Schema.Types.ObjectId,
      ref: "OutboxEvent",
      default: null,
      immutable: true,
    },
    readAt: { type: Date, default: null },
    email: {
      type: new Schema(
        {
          status: { type: String, enum: EMAIL_DELIVERY_STATUSES, required: true },
          attempts: { type: Number, required: true, default: 0 },
          // when the sender may (re)try it; also a lock while one sender works on it
          nextAttemptAt: { type: Date, default: null },
          sentAt: { type: Date, default: null },
          lastError: { type: String, default: null },
        },
        { _id: false },
      ),
      required: true,
    },
  },
  { timestamps: true, strict: true, collection: "notifications" },
);

notificationSchema.index(
  { sourceEventId: 1, userId: 1, type: 1 },
  { unique: true, partialFilterExpression: { sourceEventId: { $type: "objectId" } } },
);
notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, readAt: 1 });
notificationSchema.index({ "email.status": 1, "email.nextAttemptAt": 1 });

export type NotificationDocument = HydratedDocument<InferSchemaType<typeof notificationSchema>>;

export const Notification = mongoose.model("Notification", notificationSchema);
