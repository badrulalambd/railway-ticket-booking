import { Router } from "express";
import adminController from "./admin.controller.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";

/**
 * LAYER: ROUTE — paths + middleware wiring only (docs/03 §2.1).
 *
 * EVERY route here is `requireAuth` + `requireRole("admin")` (docs/04
 * §2.10: all `/admin/*` is admin-only). The middleware runs before any
 * handler, so a passenger or staff caller gets 401/403 with a JSON
 * envelope and never reaches the service layer.
 */
export const adminRouter = Router();

adminRouter.get("/users", requireAuth, requireRole("admin"), adminController.listUsers);

adminRouter.patch(
  "/users/:id/role",
  requireAuth,
  requireRole("admin"),
  adminController.changeUserRole,
);

adminRouter.get(
  "/bookings",
  requireAuth,
  requireRole("admin"),
  adminController.listBookings,
);
