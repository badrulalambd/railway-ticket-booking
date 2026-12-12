import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";

/**
 * Train management tests (train-mgmt stage).
 *
 * Runs against a throwaway in-memory MongoDB; it NEVER touches Atlas.
 * The app is imported dynamically AFTER MONGODB_URI is set, because
 * src/config/db.ts reads the environment at module load.
 *
 * Covered:
 *  1. GET  /api/v1/train       — public read stays public (200 anon)
 *  2. POST /api/v1/train       — 401 anon, 403 passenger, 201 staff/admin,
 *                                400 validation, 409 duplicate number
 *  3. PATCH /api/v1/train/:id  — 401/403, 400 invalid body, 404 unknown id,
 *                                400/409 number conflicts, 200 + takes effect
 *  4. DELETE /api/v1/train/:id — 401/403, 404 unknown, 200 then 404 on reuse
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

/** A valid train body; each test tweaks what it needs. */
function trainBody(overrides: Record<string, unknown> = {}) {
  return {
    name: "Subarna Express",
    trainNumber: `70${seq++}`,
    type: "Intercity",
    fromStation: "Dhaka",
    toStation: "Chattogram",
    departureTime: "07:00",
    arrivalTime: "12:20",
    duration: "5h 20m",
    distance: 346,
    fare: 405,
    coaches: [
      { name: "AC_B", type: "AC Berth", totalSeats: 20 },
      { name: "SHOVAN", type: "Shovon", totalSeats: 60 },
    ],
    isActive: true,
    ...overrides,
  };
}

beforeAll(async () => {
  mongod = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.MONGODB_URI = mongod.getUri();
  process.env.BETTER_AUTH_SECRET = "test-only-secret-0123456789abcdef0123456789abcdef";
  process.env.BETTER_AUTH_URL = "http://localhost:4000";
  process.env.NODE_ENV = "test";

  const [appMod, serviceMod, modelMod] = await Promise.all([
    import("../src/app.js"),
    import("../src/modules/auth/auth.service.js"),
    import("../src/modules/auth/auth.model.js"),
  ]);
  app = appMod.default;
  authService = serviceMod.default;
  setUserRole = modelMod.setUserRole;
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
  expect([200, 201]).toContain(res.status);
  const user = (res.body as { user?: { id?: string; email?: string } }).user;
  expect(user?.id, "sign-up response must include the created user").toBeTruthy();
  return { agent, user: user as { id: string; email: string } };
}

/** Sign up a fresh passenger and promote them to staff via the model. */
async function makeStaff(prefix: string) {
  const staff = await signUpAgent(uniq(prefix));
  expect(await setUserRole(staff.user.id, "staff")).toBe(true);
  return staff;
}

/** Create an admin account (new email each call) and return its agent. */
async function makeAdmin() {
  const email = uniq("admin");
  const created = await authService.createAdminUser({
    email,
    password: PASSWORD,
    name: "Train Admin",
  });
  expect(created.ok, `createAdminUser failed: ${JSON.stringify(created)}`).toBe(true);
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/sign-in/email").send({
    email,
    password: PASSWORD,
  });
  expect(res.status).toBe(200);
  return { agent, email };
}

describe("GET /api/v1/train — public catalogue", () => {
  it("200 for anonymous callers (search/browse flows depend on it)", async () => {
    const res = await request(app).get("/api/v1/train");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });
});

describe("POST /api/v1/train — create", () => {
  it("401 with the standard envelope for anonymous callers", async () => {
    const res = await request(app).post("/api/v1/train").send(trainBody());
    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      data: null,
      error: { code: "UNAUTHORIZED", message: expect.any(String) },
    });
  });

  it("403 for a passenger", async () => {
    const { agent } = await signUpAgent(uniq("pax"));
    const res = await agent.post("/api/v1/train").send(trainBody());
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("400 + INVALID_TRAIN when required fields are missing", async () => {
    const { agent } = await makeStaff("staff-invalid");
    const res = await agent.post("/api/v1/train").send({ name: "  " });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_TRAIN");
    expect(res.body.error.message).toBeTruthy();
  });

  it("400 for a bad time format and for identical stations", async () => {
    const { agent } = await makeStaff("staff-shape");
    const badTime = await agent
      .post("/api/v1/train")
      .send(trainBody({ departureTime: "7am" }));
    expect(badTime.status).toBe(400);
    expect(badTime.body.error.message).toMatch(/Departure time/);

    const sameStation = await agent
      .post("/api/v1/train")
      .send(trainBody({ toStation: "dhaka" }));
    expect(sameStation.status).toBe(400);
    expect(sameStation.body.error.message).toMatch(/different/);
  });

  it("400 when no coaches are provided", async () => {
    const { agent } = await makeStaff("staff-coaches");
    const res = await agent.post("/api/v1/train").send(trainBody({ coaches: [] }));
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/coach/i);
  });

  it("201 for a staff member, returning the created train", async () => {
    const { agent } = await makeStaff("staff-create");
    const res = await agent.post("/api/v1/train").send(trainBody());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      name: "Subarna Express",
      type: "Intercity",
      isActive: true,
    });
    expect(typeof res.body.data._id).toBe("string");
    expect(res.body.data.createdAt).toBeTruthy();
  });

  it("201 for an admin", async () => {
    const { agent } = await makeAdmin();
    const res = await agent.post("/api/v1/train").send(trainBody());
    expect(res.status).toBe(201);
  });

  it("409 DUPLICATE_TRAIN_NUMBER for a number already in use", async () => {
    const { agent } = await makeStaff("staff-dup");
    const first = await agent.post("/api/v1/train").send(trainBody());
    expect(first.status).toBe(201);
    const number = first.body.data.trainNumber as string;

    const second = await agent
      .post("/api/v1/train")
      .send(trainBody({ name: "Impostor Express", trainNumber: number }));
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("DUPLICATE_TRAIN_NUMBER");
  });
});

describe("PATCH /api/v1/train/:id — update", () => {
  it("401 anon, 403 passenger, 200 staff/admin", async () => {
    const created = await (
      await makeStaff("staff-patch-seed")
    ).agent
      .post("/api/v1/train")
      .send(trainBody());
    expect(created.status).toBe(201);
    const id = created.body.data._id as string;

    const anon = await request(app).patch(`/api/v1/train/${id}`).send(trainBody());
    expect(anon.status).toBe(401);

    const { agent: pax } = await signUpAgent(uniq("pax-patch"));
    const forbidden = await pax.patch(`/api/v1/train/${id}`).send(trainBody());
    expect(forbidden.status).toBe(403);

    const ok = await (
      await makeStaff("staff-patch")
    ).agent
      .patch(`/api/v1/train/${id}`)
      .send(trainBody({ fare: 500 }));
    expect(ok.status).toBe(200);
    expect(ok.body.data.fare).toBe(500);
  });

  it("404 for an unknown id", async () => {
    const { agent } = await makeStaff("staff-404");
    const res = await agent.patch("/api/v1/train/no-such-id").send(trainBody());
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("TRAIN_NOT_FOUND");
  });

  it("400 for an invalid body (id is not consulted)", async () => {
    const { agent } = await makeStaff("staff-bad-body");
    const res = await agent.patch("/api/v1/train/no-such-id").send({ fare: -1 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_TRAIN");
  });

  it("409 when taking another train's number, 200 keeping its own", async () => {
    const { agent } = await makeStaff("staff-num");
    const a = await agent.post("/api/v1/train").send(trainBody());
    const b = await agent.post("/api/v1/train").send(trainBody());
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    const aId = a.body.data._id as string;
    const bNumber = b.body.data.trainNumber as string;

    const clash = await agent
      .patch(`/api/v1/train/${aId}`)
      .send(trainBody({ trainNumber: bNumber }));
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe("DUPLICATE_TRAIN_NUMBER");

    const own = await agent
      .patch(`/api/v1/train/${aId}`)
      .send(trainBody({ trainNumber: a.body.data.trainNumber, fare: 999 }));
    expect(own.status).toBe(200);
    expect(own.body.data.fare).toBe(999);
  });

  it("the update is visible through the public GET list", async () => {
    const { agent } = await makeStaff("staff-visibility");
    const created = await agent
      .post("/api/v1/train")
      .send(trainBody({ name: "Visibility Express" }));
    const id = created.body.data._id as string;

    await agent.patch(`/api/v1/train/${id}`).send(trainBody({ name: "Renamed Express" }));

    const list = await request(app).get("/api/v1/train");
    const row = (list.body.data as Array<{ _id: string; name: string }>).find(
      (t) => t._id === id,
    );
    expect(row?.name).toBe("Renamed Express");
  });
});

describe("DELETE /api/v1/train/:id — permanent delete", () => {
  it("401 anon, 403 passenger", async () => {
    const { agent: staff } = await makeStaff("staff-del-seed");
    const created = await staff.post("/api/v1/train").send(trainBody());
    const id = created.body.data._id as string;

    const anon = await request(app).delete(`/api/v1/train/${id}`);
    expect(anon.status).toBe(401);

    const { agent: pax } = await signUpAgent(uniq("pax-del"));
    const forbidden = await pax.delete(`/api/v1/train/${id}`);
    expect(forbidden.status).toBe(403);

    // leave the row for the next test to delete
    expect(created.status).toBe(201);
  });

  it("404 for an unknown id", async () => {
    const { agent } = await makeStaff("staff-del-404");
    const res = await agent.delete("/api/v1/train/no-such-id");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("TRAIN_NOT_FOUND");
  });

  it("200 for staff, then gone from the list and 404 on reuse", async () => {
    const { agent } = await makeStaff("staff-del");
    const created = await agent.post("/api/v1/train").send(trainBody());
    expect(created.status).toBe(201);
    const id = created.body.data._id as string;

    const del = await agent.delete(`/api/v1/train/${id}`);
    expect(del.status).toBe(200);
    expect(del.body.data).toEqual({ _id: id });

    const list = await request(app).get("/api/v1/train");
    const row = (list.body.data as Array<{ _id: string }>).find((t) => t._id === id);
    expect(row).toBeUndefined();

    const again = await agent.delete(`/api/v1/train/${id}`);
    expect(again.status).toBe(404);
  });

  it("200 for an admin", async () => {
    const { agent: staff } = await makeStaff("staff-del-admin-seed");
    const created = await staff.post("/api/v1/train").send(trainBody());
    const id = created.body.data._id as string;

    const { agent: admin } = await makeAdmin();
    const del = await admin.delete(`/api/v1/train/${id}`);
    expect(del.status).toBe(200);
  });
});
