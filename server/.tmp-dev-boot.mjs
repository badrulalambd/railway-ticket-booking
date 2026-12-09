/**
 * TEMPORARY dev/E2E boot helper (2026-12-09) — NOT part of the source tree.
 *
 * Starts an in-memory MongoDB replica set, then runs the real API
 * (src/server.ts via tsx) against it, so browser E2E verification never
 * writes test users into the stakeholder's Atlas cluster.
 *
 * Delete after use.
 */
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { spawn } from "node:child_process";

const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
console.log("[dev-db] in-memory MongoDB ready at", replSet.getUri());

const child = spawn(
  process.execPath,
  ["node_modules/tsx/dist/cli.mjs", "src/server.ts"],
  {
    cwd: process.cwd(),
    stdio: "inherit",
    env: {
      ...process.env,
      MONGODB_URI: replSet.getUri(),
      BETTER_AUTH_URL: "http://localhost:4000",
      NODE_ENV: "development",
    },
  }
);

child.on("exit", async (code) => {
  try {
    await replSet.stop();
  } catch {
    /* already stopped */
  }
  process.exit(code ?? 0);
});

const stop = async () => {
  child.kill("SIGTERM");
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
