import type { IncomingHttpHeaders } from "node:http";
import { fromNodeHeaders } from "better-auth/node";
import { auth, ROLE_VALUES, type Role } from "../../config/auth.js";
import {
  countAdmins,
  findUserByEmail,
  findUserById,
  listUsers,
  setUserRole,
} from "./auth.model.js";

/**
 * LAYER: SERVICE — auth business rules. No HTTP/response objects here
 * (docs/03 §2.1); everything returns a discriminated result union that the
 * controller maps to a status code.
 *
 * - getSessionUser: resolves the session cookie → the authenticated user.
 * - createAdminUser: bootstrap an admin WITHOUT any HTTP surface
 *   (stakeholder decision 2026-12-09: CLI only). Sign-up happens through
 *   Better Auth (hashed password), then the role is promoted via the
 *   server-owned model write — never via a client-writable field.
 * - listAllUsers / changeUserRole: admin-dashboard user management
 *   (docs/04 §2.9), called only from the admin module's routes, which
 *   sit behind requireAuth + requireRole("admin").
 */

/** Result union: services never touch Express. */
export type ServiceResult<T> =
  { ok: true; data: T } | { ok: false; code: string; message: string };

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  emailVerified: boolean;
}

/**
 * Read the session from request headers and return the user.
 * Missing/expired session or unknown user → ok:false (caller maps to 401).
 */
const getSessionUser = async (
  headers: IncomingHttpHeaders,
): Promise<ServiceResult<SessionUser>> => {
  let session: Awaited<ReturnType<typeof auth.api.getSession>>;
  try {
    session = await auth.api.getSession({
      headers: fromNodeHeaders(headers),
    });
  } catch {
    return { ok: false, code: "SESSION_INVALID", message: "Invalid session" };
  }

  if (!session?.user) {
    return {
      ok: false,
      code: "UNAUTHENTICATED",
      message: "No active session",
    };
  }

  return {
    ok: true,
    data: {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      role: (session.user as { role?: Role }).role ?? "passenger",
      emailVerified: session.user.emailVerified ?? false,
    },
  };
};

export interface CreateAdminInput {
  email: string;
  password: string;
  name: string;
}

/**
 * Create (or converge on) an admin account.
 *
 * Security properties:
 *  - Never called from an HTTP route — only from scripts/create-admin.ts.
 *  - Password is only ever passed to Better Auth, which hashes it; it is
 *    never logged, echoed back, or stored in plain text.
 *  - Idempotent: an existing admin with the same email is reported, not
 *    overwritten. An existing NON-admin with the email is refused so we
 *    never silently elevate an arbitrary account.
 */
const createAdminUser = async (
  input: CreateAdminInput,
): Promise<
  ServiceResult<{
    outcome: "created" | "already-admin";
    userId: string;
    email: string;
  }>
> => {
  const email = input.email.trim().toLowerCase();

  const existing = await findUserByEmail(email);
  if (existing) {
    if (existing.role === "admin") {
      return {
        ok: true,
        data: {
          outcome: "already-admin",
          userId: existing._id.toString(),
          email: existing.email,
        },
      };
    }
    return {
      ok: false,
      code: "USER_EXISTS_NOT_ADMIN",
      message:
        "An account with this email already exists and is not an admin; refusing to change its role",
    };
  }

  // Sign-up through Better Auth: password is hashed by the framework, and
  // role cannot be supplied because additionalFields.role.input = false.
  const created = await auth.api.signUpEmail({
    body: {
      email,
      password: input.password,
      name: input.name,
    },
  });

  if (!created?.user?.id) {
    return {
      ok: false,
      code: "SIGNUP_FAILED",
      message: "Better Auth sign-up did not return a user",
    };
  }

  // Server-owned promotion: the only code path that assigns "admin".
  const promoted = await setUserRole(created.user.id, "admin");
  if (!promoted) {
    return {
      ok: false,
      code: "ROLE_WRITE_FAILED",
      message: "User was created but the admin role could not be applied",
    };
  }

  return {
    ok: true,
    data: { outcome: "created", userId: created.user.id, email },
  };
};

/** Diagnostic for the CLI: how many admins exist right now. */
const adminCount = async (): Promise<number> => {
  return await countAdmins();
};

/** User row as the admin dashboard sees it (never includes credentials). */
export interface AdminUserSummary {
  id: string;
  email: string;
  name: string;
  role: Role;
  emailVerified: boolean;
  createdAt: Date | null;
}

const toSummary = (doc: {
  _id: { toString(): string };
  email: string;
  name: string;
  role?: Role;
  emailVerified?: boolean;
  createdAt?: Date;
}): AdminUserSummary => ({
  id: doc._id.toString(),
  email: doc.email,
  name: doc.name,
  role: doc.role ?? "passenger",
  emailVerified: doc.emailVerified ?? false,
  createdAt: doc.createdAt ?? null,
});

/**
 * Every account, newest first (admin dashboard — docs/04 §2.9).
 * Authorization is NOT done here: the route sits behind
 * requireAuth + requireRole("admin"); this function only reads.
 */
const listAllUsers = async (): Promise<ServiceResult<AdminUserSummary[]>> => {
  const docs = await listUsers();
  return { ok: true, data: docs.map(toSummary) };
};

/**
 * Change another user's role (admin dashboard — docs/04 §2.9).
 *
 * Rules:
 *  - The role must be one of the three approved values (docs/01 §2).
 *  - The target must exist (404), otherwise a typo'd id would look like
 *    a successful write.
 *  - The LAST admin can never be demoted: an empty admin table would
 *    lock everyone out of administration with no HTTP surface to fix it
 *    (bootstrap is CLI-only by decision 2026-12-09).
 *  - The write goes through setUserRole — the single server-owned role
 *    write in the codebase (AM-1). Clients still cannot set `role`
 *    themselves: Better Auth has `input: false` on that field.
 */
const changeUserRole = async (
  targetId: string,
  nextRole: string,
): Promise<ServiceResult<AdminUserSummary>> => {
  if (!ROLE_VALUES.includes(nextRole as Role)) {
    return {
      ok: false,
      code: "INVALID_ROLE",
      message: `Role must be one of: ${ROLE_VALUES.join(", ")}`,
    };
  }
  const role = nextRole as Role;

  const target = await findUserById(targetId);
  if (!target) {
    return { ok: false, code: "USER_NOT_FOUND", message: "No user with that id" };
  }

  // Idempotent: no write (and no last-admin check) when nothing changes.
  if ((target.role ?? "passenger") === role) {
    return { ok: true, data: toSummary(target) };
  }

  if (target.role === "admin" && role !== "admin") {
    const admins = await countAdmins();
    if (admins <= 1) {
      return {
        ok: false,
        code: "LAST_ADMIN",
        message: "The last administrator cannot be demoted",
      };
    }
  }

  const written = await setUserRole(targetId, role);
  if (!written) {
    return {
      ok: false,
      code: "ROLE_WRITE_FAILED",
      message: "The role could not be written",
    };
  }

  return { ok: true, data: { ...toSummary(target), role } };
};

export default {
  getSessionUser,
  createAdminUser,
  adminCount,
  listAllUsers,
  changeUserRole,
};
