import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";

/**
 * Dashboard authorization tests (instant-navbar + role-dashboards stage).
 *
 * Runs against a throwaway in-memory MongoDB; it NEVER touches Atlas.
 * The app is imported dynamically AFTER MONGODB_URI is set, because
 * src/config/db.ts reads the environment at module load.
 *
 * Covered:
 *  1. GET /api/v1/bookings            — 401 anon, own-only for a passenger,
 *                                        403 staff, 403 admin (admins use
 *                                        /admin/bookings), query validation
 *  2. GET  /api/v1/admin/users        — 401/403 for every non-admin, 200 admin
 *  3. PATCH /api/v1/admin/users/:id/role — 401/403, 400 invalid role,
 *                                        404 unknown id, 200 + takes effect on
 *                                        the target's own session, LAST_ADMIN
 *                                        demotion refused (409)
 *  4. GET  /api/v1/admin/bookings     — 401/403 non-admin, all bookings for
 *                                        an admin, filters + meta
 */

import type appModule from "../src/app.js";
import type authServiceModule from "../src/modules/auth/auth.service.js";
import type { setUserRole as setUserRoleFn } from "../src/modules/auth/auth.model.js";

type App = typeof appModule;
type AuthService = typeof authServiceModule;
type SetUserRole = typeof setUserRoleFn;

let app: App;
let authService: AuthService;
let setUserRole: SetUserRole;
let mongod: MongoMemoryReplSet;

const PASSWORD = "Passw0rd!test";

let seq = 0;
const uniq = (prefix: string): string => `${prefix}-${Date.now()}-${seq++}@test.local`;

/** Ids of the two bookings seeded for the shared "owner" account. */
let ownerBookingIds: string[] = [];

beforeAll(async () => {
  // Replica set (not standalone): Better Auth's Mongo adapter writes with
  // transactions — see tests/auth.test.ts for the full rationale.
  mongod = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.MONGODB_URI = mongod.getUri();
  process.env.BETTER_AUTH_SECRET = "test-only-secret-0123456789abcdef0123456789abcdef";
  process.env.BETTER_AUTH_URL = "http://localhost:4000";
  process.env.NODE_ENV = "test";

  const [appMod, serviceMod, modelMod, dbMod] = await Promise.all([
    import("../src/app.js"),
    import("../src/modules/auth/auth.service.js"),
    import("../src/modules/auth/auth.model.js"),
    import("../src/config/db.js"),
  ]);
  app = appMod.default;
  authService = serviceMod.default;
  setUserRole = modelMod.setUserRole;

  // ---- seed users ------------------------------------------------------
  const owner = await signUpAgent(uniq("owner"), "Own Bookings");
  const other = await signUpAgent(uniq("other"), "Other Passenger");

  // ---- seed bookings: the booking stage does not write yet, so the
  // collection is populated directly, mirroring docs/03 §3.3 -----------
  const bookings = dbMod.db.collection("bookings");
  const now = Date.now();

  const ownConfirmed = await bookings.insertOne({
    userId: owner.user.id,
    pnr: "PNR0001",
    trainRunId: "run-1",
    journeyDate: new Date("2026-12-20T00:00:00.000Z"),
    state: "CONFIRMED",
    seatRefs: [{ coachId: "c1", seatLabel: "12A" }],
    fareTotalMinor: 63400,
    attemptNo: 1,
    createdAt: new Date(now - 3_600_000),
    updatedAt: new Date(now - 3_600_000),
  });

  const ownHeld = await bookings.insertOne({
    userId: owner.user.id,
    trainRunId: "run-2",
    journeyDate: new Date("2026-12-25T00:00:00.000Z"),
    state: "HELD",
    seatRefs: [{ coachId: "c2", seatLabel: "7B" }],
    fareTotalMinor: 45000,
    holdExpiresAt: new Date(now + 600_000),
    attemptNo: 1,
    createdAt: new Date(now),
    updatedAt: new Date(now),
  });

  await bookings.insertOne({
    userId: other.user.id,
    pnr: "PNR0002",
    trainRunId: "run-1",
    journeyDate: new Date("2026-11-01T00:00:00.000Z"),
    state: "CONFIRMED",
    seatRefs: [{ coachId: "c1", seatLabel: "3D" }],
    fareTotalMinor: 63400,
    attemptNo: 1,
    createdAt: new Date(now - 7_200_000),
    updatedAt: new Date(now - 7_200_000),
  });

  await bookings.insertOne({
    userId: other.user.id,
    trainRunId: "run-3",
    journeyDate: new Date("2026-10-01T00:00:00.000Z"),
    state: "EXPIRED",
    seatRefs: [{ coachId: "c3", seatLabel: "1A" }],
    fareTotalMinor: 30000,
    attemptNo: 1,
    createdAt: new Date(now - 10_800_000),
    updatedAt: new Date(now - 10_800_000),
  });

  ownerBookingIds = [ownHeld.insertedId.toString(), ownConfirmed.insertedId.toString()];
});

afterAll(async () => {
  try {
    const { disconnectFromMongoDB } = await import("../src/config/db.js");
    await disconnectFromMongoDB();
  } catch {
    // already closed — nothing to do
  }
  await mongod.stop();
});

/** Sign up through the real HTTP endpoint; returns an authenticated agent. */
async function signUpAgent(email: string, name = "Test User") {
  const agent = request.agent(app);
  const res = await agent
    .post("/api/auth/sign-up/email")
    .send({ email, password: PASSWORD, name });
  if (res.status !== 200 && res.status !== 201) {
    console.error(`sign-up failed (${res.status}) for ${email}:`, res.body);
  }
  expect([200, 201]).toContain(res.status);
  const user = (res.body as { user?: { id?: string; email?: string } }).user;
  expect(user?.id, "sign-up response must include the created user").toBeTruthy();
  return { agent, user: user as { id: string; email: string } };
}

/** Sign in through the real HTTP endpoint; returns an authenticated agent. */
async function signInAgent(email: string, password = PASSWORD) {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/sign-in/email").send({ email, password });
  return { agent, status: res.status };
}

/** Create an admin account (new email each call) and return its agent. */
async function makeAdmin() {
  const email = uniq("admin");
  const created = await authService.createAdminUser({
    email,
    password: PASSWORD,
    name: "Dashboard Admin",
  });
  expect(created.ok, `createAdminUser failed: ${JSON.stringify(created)}`).toBe(true);
  const { agent, status } = await signInAgent(email);
  expect(status).toBe(200);
  return { agent, email };
}

/** Sign up a fresh passenger and promote them to staff via the model. */
async function signUpStaff(prefix: string) {
  const staff = await signUpAgent(uniq(prefix));
  expect(await setUserRole(staff.user.id, "staff")).toBe(true);
  return staff;
}

describe("GET /api/v1/bookings — passenger's own bookings", () => {
  it("401 with the standard envelope for anonymous callers", async () => {
    const res = await request(app).get("/api/v1/bookings");
    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      data: null,
      error: { code: "UNAUTHORIZED", message: expect.any(String) },
    });
  });

  it("200 for a passenger with no bookings: empty data, zero meta", async () => {
    const { agent } = await signUpAgent(uniq("pax-empty"));
    const res = await agent.get("/api/v1/bookings");

    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 0 });
    expect(res.body.data).toEqual([]);
  });

  it("returns only the caller's bookings, in the docs/04 §2.8 shape", async () => {
    const { agent, user } = await signUpAgent(uniq("pax-shape"), "Shape");
    const { db } = await import("../src/config/db.js");
    const bookings = db.collection("bookings");
    const now = Date.now();

    const confirmed = await bookings.insertOne({
      userId: user.id,
      pnr: "PNR-SHAPE",
      trainRunId: "run-shape",
      journeyDate: new Date("2026-12-30T00:00:00.000Z"),
      state: "CONFIRMED",
      seatRefs: [{ coachId: "c9", seatLabel: "4F" }],
      fareTotalMinor: 12345,
      attemptNo: 1,
      createdAt: new Date(now - 60_000),
      updatedAt: new Date(now - 60_000),
    });
    await bookings.insertOne({
      userId: user.id,
      trainRunId: "run-shape",
      journeyDate: new Date("2027-01-05T00:00:00.000Z"),
      state: "HELD",
      seatRefs: [{ coachId: "c9", seatLabel: "4G" }],
      fareTotalMinor: 12345,
      holdExpiresAt: new Date(now + 300_000),
      attemptNo: 1,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    });

    // Another account's row, to prove scoping.
    const other = await signUpAgent(uniq("pax-other"));
    await bookings.insertOne({
      userId: other.user.id,
      pnr: "PNR-OTHER",
      trainRunId: "run-x",
      journeyDate: new Date("2026-12-01T00:00:00.000Z"),
      state: "CONFIRMED",
      seatRefs: [{ coachId: "c1", seatLabel: "1X" }],
      fareTotalMinor: 100,
      attemptNo: 1,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    });

    const res = await agent.get("/api/v1/bookings");
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 2 });

    const rows = res.body.data as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    const newest = rows[0] as Record<string, unknown>;
    const older = rows[1] as Record<string, unknown>;
    expect(newest).toMatchObject({
      id: expect.any(String),
      pnr: null,
      state: "HELD",
      train: "run-shape",
      seats: ["4G"],
      fareTotalMinor: 12345,
    });
    expect(typeof newest.journeyDate).toBe("string");
    expect(typeof newest.createdAt).toBe("string");
    expect(newest.holdExpiresAt).toEqual(expect.any(String));

    expect(older).toMatchObject({
      id: confirmed.insertedId.toString(),
      pnr: "PNR-SHAPE",
      state: "CONFIRMED",
      seats: ["4F"],
      holdExpiresAt: null,
    });

    expect(JSON.stringify(res.body)).not.toContain("PNR-OTHER");

    const theirs = await other.agent.get("/api/v1/bookings");
    expect(theirs.body.meta.total).toBe(1);
    expect(theirs.body.data[0].pnr).toBe("PNR-OTHER");
  });

  it("filters by state and paginates", async () => {
    const { agent, user } = await signUpAgent(uniq("pax-filter"));
    const { db } = await import("../src/config/db.js");
    const bookings = db.collection("bookings");
    const now = Date.now();

    const rows = [
      { state: "CONFIRMED", offset: 0 },
      { state: "CONFIRMED", offset: 1 },
      { state: "EXPIRED", offset: 2 },
    ];
    for (const row of rows) {
      await bookings.insertOne({
        userId: user.id,
        trainRunId: "run-f",
        journeyDate: new Date("2026-12-15T00:00:00.000Z"),
        state: row.state,
        seatRefs: [{ coachId: "c1", seatLabel: `1${row.offset}` }],
        fareTotalMinor: 1000,
        attemptNo: 1,
        createdAt: new Date(now - row.offset * 1000),
        updatedAt: new Date(now - row.offset * 1000),
      });
    }

    const confirmed = await agent.get("/api/v1/bookings?state=CONFIRMED");
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.meta.total).toBe(2);

    const paged = await agent.get("/api/v1/bookings?state=CONFIRMED&page=2&limit=1");
    expect(paged.status).toBe(200);
    expect(paged.body.data).toHaveLength(1);
    expect(paged.body.meta).toEqual({ page: 2, limit: 1, total: 2 });
  });

  it("400 on an unknown state or a bad page", async () => {
    const { agent } = await signUpAgent(uniq("pax-badquery"));

    const badState = await agent.get("/api/v1/bookings?state=CONFIRMD");
    expect(badState.status).toBe(400);
    expect(badState.body.error.code).toBe("INVALID_QUERY");

    const badPage = await agent.get("/api/v1/bookings?page=0");
    expect(badPage.status).toBe(400);
    expect(badPage.body.error.code).toBe("INVALID_QUERY");
  });

  it("403 for a staff member", async () => {
    const staff = await signUpStaff("staff-pax");
    const res = await staff.agent.get("/api/v1/bookings");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("403 for an admin — admins read /api/v1/admin/bookings instead", async () => {
    const { agent } = await makeAdmin();
    const res = await agent.get("/api/v1/bookings");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });
});

describe("GET /api/v1/admin/users", () => {
  it("401 for anonymous callers", async () => {
    const res = await request(app).get("/api/v1/admin/users");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHORIZED");
  });

  it("403 for a passenger and for a staff member", async () => {
    const pax = await signUpAgent(uniq("pax-users"));
    const asPassenger = await pax.agent.get("/api/v1/admin/users");
    expect(asPassenger.status).toBe(403);
    expect(asPassenger.body.error.code).toBe("FORBIDDEN");

    const staff = await signUpStaff("staff-users");
    const asStaff = await staff.agent.get("/api/v1/admin/users");
    expect(asStaff.status).toBe(403);
    expect(asStaff.body.error.code).toBe("FORBIDDEN");
  });

  it("200 for an admin, listing accounts with roles and no credentials", async () => {
    const { agent, email } = await makeAdmin();
    const res = await agent.get("/api/v1/admin/users");

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.data.length).toBeGreaterThan(0);

    const adminRow = (res.body.data as Array<Record<string, unknown>>).find(
      (row) => row.email === email,
    );
    expect(adminRow).toMatchObject({
      role: "admin",
      name: "Dashboard Admin",
    });
    expect(typeof adminRow?.id).toBe("string");
    // Passwords are hashed into `account` — nothing secret may leak here.
    expect(JSON.stringify(res.body)).not.toContain("password");
  });
});

describe("PATCH /api/v1/admin/users/:id/role", () => {
  it("401 for anonymous callers", async () => {
    const res = await request(app)
      .patch("/api/v1/admin/users/aaaaaaaaaaaaaaaaaaaaaaaa/role")
      .send({ role: "staff" });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHORIZED");
  });

  it("403 when a passenger tries to change a role (no escalation)", async () => {
    const pax = await signUpAgent(uniq("pax-escalate"));
    const target = await signUpAgent(uniq("pax-target"));

    const res = await pax.agent
      .patch(`/api/v1/admin/users/${target.user.id}/role`)
      .send({ role: "admin" });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");

    // The target really is untouched.
    const me = await target.agent.get("/api/v1/auth/me");
    expect(me.body.data.role).toBe("passenger");
  });

  it("403 when a staff member tries to change a role", async () => {
    const staff = await signUpStaff("staff-escalate");
    const target = await signUpAgent(uniq("staff-target"));

    const res = await staff.agent
      .patch(`/api/v1/admin/users/${target.user.id}/role`)
      .send({ role: "admin" });
    expect(res.status).toBe(403);
  });

  it("400 for a missing or invalid role, 404 for an unknown id", async () => {
    const { agent } = await makeAdmin();

    const missing = await agent
      .patch("/api/v1/admin/users/aaaaaaaaaaaaaaaaaaaaaaaa/role")
      .send({});
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe("INVALID_ROLE");

    const invalid = await agent
      .patch("/api/v1/admin/users/aaaaaaaaaaaaaaaaaaaaaaaa/role")
      .send({ role: "superuser" });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("INVALID_ROLE");
    expect(invalid.body.error.message).toContain("passenger");

    const unknownId = await agent
      .patch("/api/v1/admin/users/aaaaaaaaaaaaaaaaaaaaaaaa/role")
      .send({ role: "staff" });
    expect(unknownId.status).toBe(404);
    expect(unknownId.body.error.code).toBe("USER_NOT_FOUND");

    const malformedId = await agent
      .patch("/api/v1/admin/users/not-an-object-id/role")
      .send({ role: "staff" });
    expect(malformedId.status).toBe(404);
    expect(malformedId.body.error.code).toBe("USER_NOT_FOUND");
  });

  it("200 for an admin: the new role is enforced everywhere afterwards", async () => {
    const { agent: adminAgent } = await makeAdmin();
    const target = await signUpAgent(uniq("pax-promote"));

    const promote = await adminAgent
      .patch(`/api/v1/admin/users/${target.user.id}/role`)
      .send({ role: "staff" });
    expect(promote.status).toBe(200);
    expect(promote.body.data).toMatchObject({
      id: target.user.id,
      role: "staff",
    });

    // 1. The target's OWN session sees the new role (server-owned write).
    const me = await target.agent.get("/api/v1/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.data.role).toBe("staff");

    // 2. The admin list reflects it.
    const list = await adminAgent.get("/api/v1/admin/users");
    const row = (list.body.data as Array<Record<string, unknown>>).find(
      (r) => r.id === target.user.id,
    );
    expect(row?.role).toBe("staff");

    // 3. The new role is actually ENFORCED for that account.
    expect((await target.agent.get("/api/v1/admin/users")).status).toBe(403);
    expect((await target.agent.get("/api/v1/bookings")).status).toBe(403);

    // 4. Demote back — same path, other direction, and passenger access
    //    is granted again.
    const demote = await adminAgent
      .patch(`/api/v1/admin/users/${target.user.id}/role`)
      .send({ role: "passenger" });
    expect(demote.status).toBe(200);
    const after = await target.agent.get("/api/v1/auth/me");
    expect(after.body.data.role).toBe("passenger");
    expect((await target.agent.get("/api/v1/bookings")).status).toBe(200);
  });

  it("200 (no-op) when the requested role equals the current one", async () => {
    const { agent: adminAgent } = await makeAdmin();
    const target = await signUpAgent(uniq("pax-noop"));

    const res = await adminAgent
      .patch(`/api/v1/admin/users/${target.user.id}/role`)
      .send({ role: "passenger" });
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe("passenger");
  });

  it("409 LAST_ADMIN: the final administrator cannot be demoted", async () => {
    const { agent: adminAgent, email } = await makeAdmin();

    // Make the "last admin" state deterministic: demote every OTHER admin
    // first (this database is throwaway), keeping only this one.
    const list = await adminAgent.get("/api/v1/admin/users");
    const otherAdmins = (list.body.data as Array<Record<string, unknown>>).filter(
      (r) => r.role === "admin" && r.email !== email,
    );
    for (const other of otherAdmins) {
      const res = await adminAgent
        .patch(`/api/v1/admin/users/${other.id as string}/role`)
        .send({ role: "passenger" });
      expect(res.status).toBe(200);
    }

    const me = await adminAgent.get("/api/v1/auth/me");
    const res = await adminAgent
      .patch(`/api/v1/admin/users/${me.body.data.id as string}/role`)
      .send({ role: "passenger" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("LAST_ADMIN");

    // Still an admin — the write was refused, not applied.
    const still = await adminAgent.get("/api/v1/auth/me");
    expect(still.body.data.role).toBe("admin");
  });
});

describe("GET /api/v1/admin/bookings", () => {
  it("401 anonymous, 403 passenger and staff, 200 admin with ALL bookings", async () => {
    const anon = await request(app).get("/api/v1/admin/bookings");
    expect(anon.status).toBe(401);
    expect(anon.body.error.code).toBe("UNAUTHORIZED");

    const pax = await signUpAgent(uniq("pax-adminbookings"));
    const asPassenger = await pax.agent.get("/api/v1/admin/bookings");
    expect(asPassenger.status).toBe(403);
    expect(asPassenger.body.error.code).toBe("FORBIDDEN");

    const staff = await signUpStaff("staff-adminbookings");
    const asStaff = await staff.agent.get("/api/v1/admin/bookings");
    expect(asStaff.status).toBe(403);

    const { agent: adminAgent } = await makeAdmin();
    const res = await adminAgent.get("/api/v1/admin/bookings");
    expect(res.status).toBe(200);
    // Every seeded row, from every user (4 pre-seeded in beforeAll).
    expect(res.body.meta.total).toBeGreaterThanOrEqual(ownerBookingIds.length + 2);
    expect(res.body.meta).toMatchObject({ page: 1, limit: 20 });
    const ids = (res.body.data as Array<{ id: string }>).map((b) => b.id);
    for (const id of ownerBookingIds) expect(ids).toContain(id);
  });

  it("filters by state and rejects an unknown state", async () => {
    const { agent: adminAgent } = await makeAdmin();

    const confirmed = await adminAgent.get("/api/v1/admin/bookings?state=CONFIRMED");
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.meta.total).toBeGreaterThanOrEqual(2);
    for (const row of confirmed.body.data as Array<{ state: string }>) {
      expect(row.state).toBe("CONFIRMED");
    }

    const bad = await adminAgent.get("/api/v1/admin/bookings?state=NOPE");
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("INVALID_QUERY");
  });
});
