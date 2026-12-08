import cookieParser from "cookie-parser";
import express from "express";
import type { Store } from "express-rate-limit";
import { API_PREFIX } from "./config/constants.js";
import type { AppConfig } from "./config/env.js";
import type { Logger } from "./config/logger.js";
import { errorHandler, notFoundHandler } from "./middlewares/error.middleware.js";
import { httpLogger, requestId } from "./middlewares/request.middleware.js";
import {
  corsPolicy,
  rateLimiter,
  requireJson,
  securityHeaders,
} from "./middlewares/security.middleware.js";
import { adminRoutes } from "./routes/admin.routes.js";
import { analyticsRoutes } from "./routes/analytics.routes.js";
import { authRoutes } from "./routes/auth.routes.js";
import { bookingRoutes } from "./routes/booking.routes.js";
import { cartRoutes } from "./routes/cart.routes.js";
import { checkoutRoutes } from "./routes/checkout.routes.js";
import { commissionRoutes } from "./routes/commission.routes.js";
import { couponRoutes } from "./routes/coupon.routes.js";
import { healthRoutes } from "./routes/health.routes.js";
import { earningsRoutes, ledgerRoutes } from "./routes/ledger.routes.js";
import { notificationRoutes } from "./routes/notification.routes.js";
import { orderRoutes } from "./routes/order.routes.js";
import { paymentProviderRoutes } from "./routes/payment-provider.routes.js";
import { paymentRoutes } from "./routes/payment.routes.js";
import { productRoutes } from "./routes/product.routes.js";
import { reconciliationRoutes } from "./routes/reconciliation.routes.js";
import { refundRoutes } from "./routes/refund.routes.js";
import { settlementRoutes } from "./routes/settlement.routes.js";
import { sellerRoutes } from "./routes/seller.routes.js";
import { storeRoutes } from "./routes/store.routes.js";
import { uploadRoutes } from "./routes/upload.routes.js";
import { userRoutes } from "./routes/user.routes.js";
import { webhookEventRoutes, webhookIngestRoutes } from "./routes/webhook.routes.js";
import { createEmailSender, type SendEmail } from "./services/email.service.js";
import type { HealthChecks } from "./services/health.service.js";
import { buildPaymentDeps, createPaymentProviders } from "./services/payment-provider.service.js";
import { createPayoutSimulator, type PayoutSimulator } from "./services/payout-simulator.js";
import type { PaymentProvider } from "./services/providers/payment-provider.js";
import { createCloudinaryStorage, type FileStorage } from "./services/storage.service.js";
import type { QueueStats } from "./services/system.service.js";
import type { EnqueueWebhook } from "./services/webhook.service.js";

interface AppOptions {
  config: AppConfig;
  logger: Logger;
  healthChecks: HealthChecks;
  // redis store in real server, tests can leave it out
  rateLimitStore?: Store;
  // separate redis store for the stricter auth limit
  authRateLimitStore?: Store;
  // tests pass a fake one to read the emails
  sendEmail?: SendEmail;
  // tests pass a fake one so nothing is uploaded to cloudinary
  storage?: FileStorage;
  // the job queue in the real server. without it, checkouts still expire
  // (the sweep and reads catch them), tests check what was scheduled.
  scheduleCheckoutExpiry?: (checkoutId: string, expiresAt: Date) => Promise<void>;
  // tests pass fakes; [] turns payments off. default: every provider whose keys are set
  paymentProviders?: readonly PaymentProvider[];
  // the webhook queue in the real server. without it events wait in the inbox
  // (the sweep queues them); tests process them directly.
  enqueueWebhook?: EnqueueWebhook;
  // the payout simulator; server.ts shares one with the worker, tests steer it
  payoutSimulator?: PayoutSimulator;
  // reads the job queues for GET /admin/system-status (server.ts); tests pass a fake
  queueStats?: QueueStats;
}

// builds the express app. it does not connect to anything, server.ts does that,
// so tests can create the app with fake health checks.
export const createApp = ({
  config,
  logger,
  healthChecks,
  rateLimitStore,
  authRateLimitStore,
  sendEmail,
  storage,
  scheduleCheckoutExpiry,
  paymentProviders,
  enqueueWebhook,
  payoutSimulator,
  queueStats,
}: AppOptions) => {
  const app = express();
  const authDeps = {
    config,
    logger,
    sendEmail: sendEmail ?? createEmailSender(config, logger),
  };
  const marketplaceDeps = {
    config,
    logger,
    storage: storage ?? createCloudinaryStorage(config),
  };
  const checkoutDeps = {
    config,
    logger,
    scheduleExpiry: scheduleCheckoutExpiry ?? (() => Promise.resolve()),
  };
  const paymentDeps = buildPaymentDeps(
    config,
    logger,
    paymentProviders ?? createPaymentProviders(config),
  );
  const settlementDeps = {
    ...paymentDeps,
    simulator: payoutSimulator ?? createPayoutSimulator(config),
  };
  const webhookDeps = {
    ...paymentDeps,
    enqueueWebhook: enqueueWebhook ?? (() => Promise.resolve()),
  };
  const authLimiter = rateLimiter(
    config.auth.rateLimit.windowMs,
    config.auth.rateLimit.max,
    authRateLimitStore,
  );

  app.disable("x-powered-by");
  app.set("trust proxy", config.http.trustProxy);
  app.set("query parser", "simple");

  // the order of these middlewares matters

  // request id + logging first
  app.use(requestId());
  app.use(httpLogger(logger));

  // security headers and CORS
  app.use(securityHeaders());
  app.use(corsPolicy(config.http.corsOrigins));

  // health routes: no rate limit and no body needed
  app.use(`${API_PREFIX}/health`, healthRoutes(healthChecks, config.health.checkTimeoutMs));

  // provider webhooks: raw body (the signature covers the exact bytes), so
  // before express.json(). also before the per-ip rate limit: providers send
  // bursts from a few ips and drop events we refuse, while a forged request is
  // turned away by one hmac check before touching the database.
  app.use(`${API_PREFIX}/webhooks`, webhookIngestRoutes(webhookDeps));

  app.use(rateLimiter(config.rateLimit.windowMs, config.rateLimit.max, rateLimitStore));

  // file uploads are multipart, so they come before the json-only rule
  app.use(API_PREFIX, uploadRoutes(marketplaceDeps));

  app.use(requireJson);
  app.use(express.json({ limit: config.http.bodyLimit, strict: true }));
  // only the refresh token cookie is read, by the /auth routes
  app.use(cookieParser());

  // feature routes
  app.use(`${API_PREFIX}/auth`, authRoutes(authDeps, authLimiter));
  app.use(`${API_PREFIX}/users`, userRoutes(config));
  app.use(`${API_PREFIX}/sellers`, sellerRoutes(config));
  app.use(`${API_PREFIX}/stores`, storeRoutes(marketplaceDeps));
  app.use(`${API_PREFIX}/products`, productRoutes(marketplaceDeps));
  app.use(`${API_PREFIX}/cart`, cartRoutes(config));
  app.use(`${API_PREFIX}/checkout`, checkoutRoutes(checkoutDeps));
  app.use(`${API_PREFIX}/orders`, orderRoutes(marketplaceDeps));
  app.use(`${API_PREFIX}/payments`, paymentRoutes(paymentDeps));
  app.use(`${API_PREFIX}/payment-providers`, paymentProviderRoutes(paymentDeps));
  app.use(`${API_PREFIX}/refunds`, refundRoutes(paymentDeps));
  app.use(`${API_PREFIX}/bookings`, bookingRoutes(paymentDeps));
  app.use(`${API_PREFIX}/notifications`, notificationRoutes(config));
  app.use(`${API_PREFIX}/analytics`, analyticsRoutes(config));
  app.use(`${API_PREFIX}/webhook-events`, webhookEventRoutes(webhookDeps));
  app.use(`${API_PREFIX}/ledger`, ledgerRoutes(paymentDeps));
  app.use(`${API_PREFIX}/earnings`, earningsRoutes(settlementDeps));
  app.use(`${API_PREFIX}/settlements`, settlementRoutes(settlementDeps));
  app.use(`${API_PREFIX}/reconciliation`, reconciliationRoutes(settlementDeps));
  app.use(`${API_PREFIX}/coupons`, couponRoutes(config));
  app.use(`${API_PREFIX}/commissions`, commissionRoutes(config));
  app.use(`${API_PREFIX}/admin`, adminRoutes(marketplaceDeps, queueStats));

  // these two must stay last
  app.use(notFoundHandler);
  app.use(errorHandler(logger));

  return app;
};
