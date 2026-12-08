import { Router } from "express";
import { createBookingController } from "../controllers/booking.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import type { PaymentDeps } from "../services/payment-provider.service.js";

export const bookingRoutes = (deps: PaymentDeps) => {
  const router = Router();
  const controller = createBookingController(deps);
  router.use(requireAuth(deps.config));

  // customers (sellers too, for what they booked themselves)
  const customer = requirePermission("bookings:read-own");
  router.get("/mine", customer, controller.mine);
  router.get("/mine/:id", customer, controller.mineOne);
  router.post("/mine/:id/cancel", customer, controller.cancel("customer"));
  router.post("/mine/:id/reschedule", customer, controller.reschedule("customer"));

  // sellers: their stores' bookings
  const seller = requirePermission("bookings:manage-own");
  router.get("/selling", seller, controller.selling);
  router.get("/selling/:id", seller, controller.sellingOne);
  router.post("/selling/:id/cancel", seller, controller.cancel("seller"));
  router.post("/selling/:id/reschedule", seller, controller.reschedule("seller"));
  router.post("/selling/:id/complete", seller, controller.complete("seller"));
  router.post("/selling/:id/no-show", seller, controller.noShow("seller"));

  // admins: any booking. fixed paths before "/:id"
  const admin = requirePermission("bookings:manage");
  router.get("/", admin, controller.list);
  router.get("/:id", admin, controller.getOne);
  router.post("/:id/cancel", admin, controller.cancel("admin"));
  router.post("/:id/reschedule", admin, controller.reschedule("admin"));
  router.post("/:id/complete", admin, controller.complete("admin"));
  router.post("/:id/no-show", admin, controller.noShow("admin"));

  return router;
};
