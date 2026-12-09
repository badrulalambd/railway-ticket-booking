import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { client, db } from "./db.js";

/**
 * Better Auth instance (auth stage, 2026-12-09).
 *
 * Decisions:
 *  - Roles: passenger | admin | staff ("staff" renamed from the docs'
 *    "Operator" by stakeholder decision, 2026-12-09 — see docs/01 amendment).
 *    The role field is `input: false`: sign-up and update-user bodies can
 *    NEVER set or change a role. Roles are written only by server-owned
 *    code (see modules/auth/auth.service.ts).
 *  - Email/password only for MVP (social/OTP are open questions Q-1/Q-2).
 *  - Rate limiting follows Better Auth's default: on in production, off in
 *    development/test.
 *  - BETTER_AUTH_SECRET / BETTER_AUTH_URL are read from the environment
 *    (server/.env — see .env.example); production fails fast without a secret.
 */

/** The three approved roles (docs/01 §2). */
export const ROLE_VALUES = ["passenger", "admin", "staff"] as const;
export type Role = (typeof ROLE_VALUES)[number];

const extraOrigins = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

export const auth = betterAuth({
  appName: "Railway Ticket Booking",
  // Explicit base URL (docs warn against request inference).
  baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:4000",
  // The Next.js dev server is a different origin (port) than this API.
  trustedOrigins: ["http://localhost:3000", "http://127.0.0.1:3000", ...extraOrigins],
  database: mongodbAdapter(db, { client }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    autoSignIn: true,
  },
  user: {
    additionalFields: {
      role: {
        type: [...ROLE_VALUES],
        required: false,
        defaultValue: "passenger",
        // Server-owned: clients cannot supply a role on sign-up or update.
        input: false,
      },
    },
  },
});
