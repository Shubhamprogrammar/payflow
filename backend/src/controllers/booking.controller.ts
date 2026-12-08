import type { Request, Response } from "express";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import {
  allBookingsQuerySchema,
  bookingParamsSchema,
  cancelBooking,
  cancelBookingSchema,
  completeBooking,
  getAnyBooking,
  getMyBooking,
  getSellingBooking,
  listAllBookings,
  listMyBookings,
  listSellingBookings,
  markNoShow,
  myBookingsQuerySchema,
  rescheduleBooking,
  rescheduleBookingSchema,
  sellingBookingsQuerySchema,
} from "../services/booking.service.js";
import type { PaymentDeps } from "../services/payment-provider.service.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

type Role = "customer" | "seller" | "admin";

export const createBookingController = (deps: PaymentDeps) => {
  // ---------- lists ----------

  // GET /bookings/mine
  const mine = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: myBookingsQuerySchema });
    const { bookings, total } = await listMyBookings(getAuth(res), query);
    sendSuccess(res, 200, bookings, paginationMeta(query.page, query.limit, total));
  };

  // GET /bookings/mine/:id
  const mineOne = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: bookingParamsSchema });
    sendSuccess(res, 200, await getMyBooking(getAuth(res), params.id));
  };

  // GET /bookings/selling
  const selling = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: sellingBookingsQuerySchema });
    const { bookings, total } = await listSellingBookings(getAuth(res), query);
    sendSuccess(res, 200, bookings, paginationMeta(query.page, query.limit, total));
  };

  // GET /bookings/selling/:id
  const sellingOne = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: bookingParamsSchema });
    sendSuccess(res, 200, await getSellingBooking(getAuth(res), params.id));
  };

  // GET /bookings (admin)
  const list = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: allBookingsQuerySchema });
    const { bookings, total } = await listAllBookings(query);
    sendSuccess(res, 200, bookings, paginationMeta(query.page, query.limit, total));
  };

  // GET /bookings/:id (admin)
  const getOne = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: bookingParamsSchema });
    sendSuccess(res, 200, await getAnyBooking(getAuth(res), params.id));
  };

  // ---------- changes (the role comes from the route, never from the request) ----------

  // POST .../:id/cancel
  const cancel = (role: Role) => async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, {
      params: bookingParamsSchema,
      body: cancelBookingSchema,
    });
    sendSuccess(
      res,
      200,
      await cancelBooking(getAuth(res), params.id, role, body, getRequestMeta(req, res), deps),
    );
  };

  // POST .../:id/reschedule
  const reschedule = (role: Role) => async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, {
      params: bookingParamsSchema,
      body: rescheduleBookingSchema,
    });
    sendSuccess(
      res,
      200,
      await rescheduleBooking(getAuth(res), params.id, role, body, getRequestMeta(req, res), deps),
    );
  };

  // POST .../:id/complete
  const complete = (role: Role) => async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: bookingParamsSchema });
    sendSuccess(
      res,
      200,
      await completeBooking(getAuth(res), params.id, role, getRequestMeta(req, res), deps),
    );
  };

  // POST .../:id/no-show
  const noShow = (role: Role) => async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: bookingParamsSchema });
    sendSuccess(
      res,
      200,
      await markNoShow(getAuth(res), params.id, role, getRequestMeta(req, res), deps),
    );
  };

  return { mine, mineOne, selling, sellingOne, list, getOne, cancel, reschedule, complete, noShow };
};
