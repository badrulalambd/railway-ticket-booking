import type { Role } from "../config/auth.js";

/**
 * Express request augmentation for the auth stage (2026-12-09).
 * `req.user` is set only by middleware/auth.middleware.ts#requireAuth
 * after a successful Better Auth session lookup. It is NEVER taken from
 * request bodies or headers other than the session cookie.
 */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  emailVerified: boolean;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthUser;
  }
}

export {};
