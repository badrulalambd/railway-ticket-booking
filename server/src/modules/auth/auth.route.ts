import { Router } from "express";
import authController from "./auth.controller.js";
import { requireAuth } from "../../middleware/auth.middleware.js";

/**
 * LAYER: ROUTE — paths + middleware wiring only (docs/03 §2.1).
 *
 * NOTE: Better Auth's own endpoints (sign-up/sign-in/sign-out/get-session/
 * update-user/change-password) are NOT here — they are mounted in app.ts
 * under `/api/auth` by the framework handler, before body parsing.
 * This router carries the small set of first-party auth endpoints under
 * the standard `/api/v1/auth` prefix.
 */
export const authRouter = Router();

// Who am I? 401 when there is no valid session.
authRouter.get("/me", requireAuth, authController.getMe);
