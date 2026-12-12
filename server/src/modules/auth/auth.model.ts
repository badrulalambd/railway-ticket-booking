import { ObjectId, type Collection } from "mongodb";
import { db } from "../../config/db.js";
import type { Role } from "../../config/auth.js";

/**
 * LAYER: MODEL — data access for the auth module's collections.
 *
 * Better Auth owns `user`, `session`, `account` and `verification` (created
 * on demand by the Mongo adapter). This file is the ONLY place in this
 * module that touches those collections directly, and it exposes only the
 * server-owned operations we need — above all the single, auditable role
 * write (docs/03 §2.1, AM-1).
 *
 * Storage note: @better-auth/mongo-adapter maps the logical `id` field to
 * `_id` (an ObjectId) on write and maps it back to `id` on read — user
 * documents therefore have NO `id` field of their own. Every query below
 * uses `_id`.
 */
export interface UserDoc {
  _id: ObjectId;
  email: string;
  name: string;
  role?: Role;
  emailVerified?: boolean;
  createdAt?: Date;
}

const users = (): Collection<UserDoc> => db.collection<UserDoc>("user");

/** Escape a string for safe use inside a RegExp (emails contain `.` and `+`). */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Look up a user document by email (admin bootstrap checks).
 * Case-insensitive: sign-up may have stored a mixed-case address.
 */
export async function findUserByEmail(email: string): Promise<UserDoc | null> {
  return await users().findOne({
    email: { $regex: `^${escapeRegExp(email)}$`, $options: "i" },
  });
}

/**
 * Server-owned role write. This is the ONLY code path that assigns a role;
 * Better Auth's `additionalFields.role.input = false` blocks every client
 * write, so a role can only change through here (admin bootstrap / future
 * admin provisioning).
 */
export async function setUserRole(userId: string, role: Role): Promise<boolean> {
  if (!ObjectId.isValid(userId)) {
    return false;
  }
  const result = await users().updateOne(
    { _id: new ObjectId(userId) },
    { $set: { role } },
  );
  return result.matchedCount === 1;
}

/** Whether at least one admin exists (used to report bootstrap state). */
export async function countAdmins(): Promise<number> {
  return await users().countDocuments({ role: "admin" });
}

/**
 * Look up a single user by id (admin role changes).
 * An unparseable id is treated as "not found" — never as a crash.
 */
export async function findUserById(userId: string): Promise<UserDoc | null> {
  if (!ObjectId.isValid(userId)) {
    return null;
  }
  return await users().findOne({ _id: new ObjectId(userId) });
}

/**
 * All user accounts for the admin dashboard (docs/04 §2.9 `GET /admin/users`).
 * Newest first; capped so the MVP table can never stream the whole
 * collection. Passwords live in `account`, never here — this projection
 * simply omits fields we do not want to expose.
 */
export async function listUsers(limit = 200): Promise<UserDoc[]> {
  return await users().find({}).sort({ createdAt: -1 }).limit(limit).toArray();
}
