import { Router } from "express";
import bookingController from "./booking.controller.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";

/**
 * LAYER: ROUTE — paths + middleware wiring only (docs/03 §2.1).
 *
 * `GET /api/v1/bookings` (docs/04 §2.8): passenger (own). Staff are
 * rejected (403) and admins use `/api/v1/admin/bookings` instead — one
 * endpoint, one meaning, no ambiguous "own vs all" behaviour.
 */
export const bookingRouter = Router();

bookingRouter.get("/", requireAuth, requireRole("passenger"), bookingController.listOwn);
