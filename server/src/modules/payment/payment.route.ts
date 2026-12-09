import { Router } from "express";
import paymentController from "./payment.controller.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";

export const paymentRouter = Router();

// Admin only (docs/01 FR-8.7): 401 without a session, 403 for any other role.
// This is the first backend-validated permission boundary in the codebase.
paymentRouter.get(
  "/",
  requireAuth,
  requireRole("admin"),
  paymentController.getAllPayments,
);
