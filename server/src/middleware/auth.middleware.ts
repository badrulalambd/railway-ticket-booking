import type { NextFunction, Request, Response } from "express";
import type { Role } from "../config/auth.js";
import authService from "../modules/auth/auth.service.js";

/**
 * Backend authentication + authorization middleware (auth stage, 2026-12-09).
 *
 * Rules (docs/01 §2, docs/03 §7):
 *  - Session is read ONLY from the Better Auth session cookie via
 *    `fromNodeHeaders` — never from a request body or a client-supplied
 *    header such as `x-user-role`.
 *  - Fail-closed: any lookup error, missing session or unknown user → 401.
 *  - Role checks happen ONLY here, server-side. The frontend gate is UX
 *    convenience, never the security boundary.
 *
 * These handlers respond directly with a JSON envelope (the server has no
 * centralized error middleware yet), so they never call next(err).
 */

/** 401 — no valid session. */
function unauthorized(res: Response): void {
  res.status(401).json({
    data: null,
    error: { code: "UNAUTHORIZED", message: "Authentication required" },
  });
}

/** 403 — authenticated but the role is not allowed. */
function forbidden(res: Response, required: readonly Role[]): void {
  res.status(403).json({
    data: null,
    error: {
      code: "FORBIDDEN",
      message: `Insufficient role: requires ${required.join(" or ")}`,
    },
  });
}

/**
 * requireAuth — resolves the Better Auth session and attaches `req.user`.
 * Responds 401 when there is no valid session.
 */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    // Session cookie → user via the auth service (middleware → service,
    // never middleware → collection, docs/03 §2.1).
    const result = await authService.getSessionUser(req.headers);

    if (!result.ok) {
      unauthorized(res);
      return;
    }

    req.user = result.data;
    next();
  } catch {
    // Fail closed: any error in session lookup means "not authenticated".
    unauthorized(res);
  }
}

/**
 * requireRole — must run AFTER requireAuth.
 * Grants access only when `req.user.role` is one of the given roles.
 */
export function requireRole(...roles: readonly Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      // No session: treat as unauthenticated, not as forbidden.
      unauthorized(res);
      return;
    }
    if (!roles.includes(req.user.role)) {
      forbidden(res, roles);
      return;
    }
    next();
  };
}
