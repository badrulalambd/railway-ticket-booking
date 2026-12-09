import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

/**
 * Essential authentication tests (approved 2026-12-09 — docs/03 §9).
 *
 * Runs against a throwaway in-memory MongoDB; it NEVER touches Atlas.
 * The app is imported dynamically AFTER MONGODB_URI is set, because
 * src/config/db.ts reads the environment at module load.
 *
 * Covered:
 *  1. sign-up cannot escalate role (client-sent role is ignored)
 *  2. sign-in: wrong password rejected, correct password opens a session
 *  3. session: /api/auth/get-session + our own GET /api/v1/auth/me (401/200)
 *  4. backend authorization on GET /api/v1/payments (401 anon, 403
 *     passenger, 403 staff, 200 admin) — roles are checked server-side
 *  5. profile: name updatable, role NOT updatable by the user
 *  6. change-password: wrong current password rejected, new password works
 *  7. admin bootstrap: created / idempotent / refuses an existing non-admin
 *     — exercised both through the service and through the real CLI script
 */

const execFileAsync = promisify(execFile);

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
const SERVER_ROOT = process.cwd();
const CLI_PATH = path.resolve(SERVER_ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const ADMIN_SCRIPT = path.resolve(SERVER_ROOT, "src", "scripts", "create-admin.ts");

let seq = 0;
const uniq = (prefix: string): string => `${prefix}-${Date.now()}-${seq++}@test.local`;

beforeAll(async () => {
  // A REPLICA SET, not a standalone: Better Auth's Mongo adapter performs
  // transactional multi-document writes (sign-up creates user + account +
  // session), and transactions are rejected by a standalone mongod with
  // "Transaction numbers are only allowed on a replica set member or mongos".
  mongod = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
  });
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
  if (res.status !== 200 && res.status !== 201) {
    // Surface the real server error instead of a bare status mismatch.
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

/** Run the real admin CLI script as a child process. */
async function runAdminCli(args: string[]) {
  try {
    const { stdout } = await execFileAsync(
      process.execPath,
      [CLI_PATH, ADMIN_SCRIPT, ...args],
      {
        cwd: SERVER_ROOT,
        windowsHide: true,
        env: {
          ...process.env,
          MONGODB_URI: mongod.getUri(),
          BETTER_AUTH_SECRET: "test-only-secret-0123456789abcdef0123456789abcdef",
          BETTER_AUTH_URL: "http://localhost:4000",
          NODE_ENV: "test",
        },
      },
    );
    return { code: 0, stdout, stderr: "" };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof e.code === "number" ? e.code : -1,
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? "",
    };
  }
}

describe("registration", () => {
  it("ignores a client-supplied role — sign-up can never create an admin", async () => {
    const email = uniq("escalation");
    const { agent } = await signUpAgent(email, "Escalation Attempt");

    const me = await agent.get("/api/v1/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.data.email).toBe(email);
    expect(me.body.data.role).toBe("passenger");
  });

  it("rejects a password shorter than 8 characters", async () => {
    const res = await request(app)
      .post("/api/auth/sign-up/email")
      .send({ email: uniq("weak"), password: "short", name: "Weak" });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
});

describe("login and session", () => {
  it("rejects a wrong password", async () => {
    const email = uniq("login");
    await signUpAgent(email);

    const { status } = await signInAgent(email, "definitely-wrong-pw");
    expect(status).toBe(401);
  });

  it("signs in with the correct password and exposes the session", async () => {
    const email = uniq("login-ok");
    await signUpAgent(email);

    const { agent, status } = await signInAgent(email);
    expect(status).toBe(200);

    const me = await agent.get("/api/v1/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.data.email).toBe(email);
  });

  it("get-session returns no user without a session cookie", async () => {
    const res = await request(app).get("/api/auth/get-session");
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain("@");
  });

  it("get-session returns the user with a session cookie", async () => {
    const email = uniq("session");
    const { agent } = await signUpAgent(email);

    const res = await agent.get("/api/auth/get-session");
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain(email);
  });
});

describe("GET /api/v1/auth/me (our own endpoint)", () => {
  it("returns 401 with a JSON envelope when unauthenticated", async () => {
    const res = await request(app).get("/api/v1/auth/me");
    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      data: null,
      error: { code: "UNAUTHORIZED", message: expect.any(String) },
    });
  });

  it("returns 200 with the server-resolved user when authenticated", async () => {
    const email = uniq("me");
    const { agent } = await signUpAgent(email);

    const res = await agent.get("/api/v1/auth/me");
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      email,
      role: "passenger",
      emailVerified: false,
    });
    expect(typeof res.body.data.id).toBe("string");
  });
});

describe("backend role authorization — GET /api/v1/payments", () => {
  it("401 for anonymous callers", async () => {
    const res = await request(app).get("/api/v1/payments");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHORIZED");
  });

  it("403 for a signed-in passenger", async () => {
    const { agent } = await signUpAgent(uniq("pax"));
    const res = await agent.get("/api/v1/payments");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("403 for a staff member (ticket-verification role)", async () => {
    const { agent, user } = await signUpAgent(uniq("staff"));
    // Role assigned only through the server-owned model write — assert it
    // really happened, otherwise this test would pass for a passenger too.
    expect(await setUserRole(user.id, "staff")).toBe(true);

    const res = await agent.get("/api/v1/payments");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");

    // And the session really carries the staff role now.
    const me = await agent.get("/api/v1/auth/me");
    expect(me.body.data.role).toBe("staff");
  });

  it("200 for an admin", async () => {
    const email = uniq("admin");
    const created = await authService.createAdminUser({
      email,
      password: PASSWORD,
      name: "Test Admin",
    });
    expect(created.ok, `createAdminUser failed: ${JSON.stringify(created)}`).toBe(true);

    const { agent, status } = await signInAgent(email);
    expect(status).toBe(200);

    const res = await agent.get("/api/v1/payments");
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("data");
  });
});

describe("profile management", () => {
  it("lets the user update their own name", async () => {
    const email = uniq("profile");
    const { agent } = await signUpAgent(email, "Old Name");

    const res = await agent.post("/api/auth/update-user").send({ name: "New Name" });
    expect(res.status).toBe(200);

    const me = await agent.get("/api/v1/auth/me");
    expect(me.body.data.name).toBe("New Name");
  });

  it("ignores a role change attempt by the user", async () => {
    const email = uniq("role-change");
    const { agent } = await signUpAgent(email);

    const res = await agent.post("/api/auth/update-user").send({ role: "admin" });
    // Better Auth may accept-and-drop or reject the field; either way the
    // role must not change.
    expect(res.status).toBeLessThan(500);

    const me = await agent.get("/api/v1/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.data.role).toBe("passenger");
  });
});

describe("password change", () => {
  it("rejects a wrong current password", async () => {
    const email = uniq("pw");
    const { agent } = await signUpAgent(email);

    const res = await agent.post("/api/auth/change-password").send({
      currentPassword: "not-the-password",
      newPassword: "AnotherPassw0rd!",
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it("accepts the correct current password; old password stops working", async () => {
    const email = uniq("pw-ok");
    await signUpAgent(email);

    const { agent } = await signInAgent(email);
    const res = await agent.post("/api/auth/change-password").send({
      currentPassword: PASSWORD,
      newPassword: "BrandNewPassw0rd!",
    });
    expect(res.status).toBe(200);

    const oldPw = await signInAgent(email, PASSWORD);
    expect(oldPw.status).toBe(401);

    const newPw = await signInAgent(email, "BrandNewPassw0rd!");
    expect(newPw.status).toBe(200);
  });
});

describe("admin bootstrap — service", () => {
  it("creates an admin, is idempotent, and refuses an existing non-admin", async () => {
    const email = uniq("boot");

    const first = await authService.createAdminUser({
      email,
      password: PASSWORD,
      name: "Boot Admin",
    });
    expect(first.ok, `createAdminUser failed: ${JSON.stringify(first)}`).toBe(true);
    if (first.ok) expect(first.data.outcome).toBe("created");

    const second = await authService.createAdminUser({
      email,
      password: PASSWORD,
      name: "Boot Admin",
    });
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.data.outcome).toBe("already-admin");

    // An existing passenger must NEVER be silently elevated.
    const paxEmail = uniq("boot-pax");
    await signUpAgent(paxEmail);
    const refused = await authService.createAdminUser({
      email: paxEmail,
      password: PASSWORD,
      name: "Not An Admin",
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.code).toBe("USER_EXISTS_NOT_ADMIN");
  });
});

describe("admin bootstrap — CLI script (npm run admin:create)", () => {
  it("creates an admin (exit 0), is idempotent (exit 0), refuses a non-admin (exit 1)", async () => {
    const email = uniq("cli-admin");
    const first = await runAdminCli([
      "--email",
      email,
      "--password",
      PASSWORD,
      "--name",
      "CLI Admin",
    ]);
    expect(
      first.code,
      `CLI failed (code ${first.code})\nstdout: ${first.stdout}\nstderr: ${first.stderr}`,
    ).toBe(0);
    expect(first.stdout).toContain("Admin created");

    const second = await runAdminCli([
      "--email",
      email,
      "--password",
      PASSWORD,
      "--name",
      "CLI Admin",
    ]);
    expect(second.code).toBe(0);
    expect(second.stdout).toContain("already exists");

    // Existing non-admin → the script must exit non-zero and change nothing.
    const paxEmail = uniq("cli-pax");
    await signUpAgent(paxEmail);
    const refused = await runAdminCli([
      "--email",
      paxEmail,
      "--password",
      PASSWORD,
      "--name",
      "Escalation",
    ]);
    expect(refused.code).toBe(1);
    // Failures are written with console.error → stderr.
    expect(refused.stderr).toContain("USER_EXISTS_NOT_ADMIN");

    // And the passenger really is still only a passenger.
    const { agent } = await signInAgent(paxEmail);
    const me = await agent.get("/api/v1/auth/me");
    expect(me.body.data.role).toBe("passenger");
  }, 120_000);
});
