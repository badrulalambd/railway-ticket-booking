import "dotenv/config";
import { connectToMongoDB, disconnectFromMongoDB } from "../config/db.js";
import authService from "../modules/auth/auth.service.js";

/**
 * Secure admin initialization — CLI ONLY (stakeholder decision 2026-12-09).
 *
 *   npm run admin:create -- --email admin@example.com --password '***' --name "Admin"
 *   (or set ADMIN_INIT_EMAIL / ADMIN_INIT_PASSWORD / ADMIN_INIT_NAME in the
 *    environment instead of passing them as arguments)
 *
 * Why a script and not an endpoint:
 *  - no HTTP surface exists to protect, so nothing to lock down or remove later;
 *  - an explicit human action in a trusted shell is the authorization;
 *  - idempotent: an existing admin is reported, never overwritten;
 *  - an existing NON-admin account with the same email is REFUSED — this
 *    script never silently elevates an arbitrary account;
 *  - the password is only ever handed to Better Auth (hashed there) and is
 *    never printed, logged, or written anywhere by this script.
 *
 * Note: arguments are visible in the process list on multi-user machines;
 * prefer the ADMIN_INIT_* environment variables there.
 */

interface Args {
  email?: string;
  password?: string;
  name?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === "--email" && value) {
      args.email = value;
      i++;
    } else if (flag === "--password" && value) {
      args.password = value;
      i++;
    } else if (flag === "--name" && value) {
      args.name = value;
      i++;
    }
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const email = args.email ?? process.env.ADMIN_INIT_EMAIL;
  const password = args.password ?? process.env.ADMIN_INIT_PASSWORD;
  const name = args.name ?? process.env.ADMIN_INIT_NAME ?? "Administrator";

  if (!email || !password) {
    console.error(
      "Usage: npm run admin:create -- --email <email> --password <password> [--name <name>]",
    );
    console.error("  (or set ADMIN_INIT_EMAIL / ADMIN_INIT_PASSWORD in the environment)");
    process.exitCode = 1;
    return;
  }
  if (password.length < 8) {
    console.error("Password must be at least 8 characters (Better Auth rule).");
    process.exitCode = 1;
    return;
  }

  const client = await connectToMongoDB();
  if (!client) {
    console.error("Could not connect to MongoDB — aborting (nothing written).");
    process.exitCode = 1;
    return;
  }

  try {
    const result = await authService.createAdminUser({
      email,
      password,
      name,
    });

    if (!result.ok) {
      // Safe to print: contains no password material.
      console.error(`Admin init failed [${result.code}]: ${result.message}`);
      process.exitCode = 1;
      return;
    }

    const admins = await authService.adminCount();
    if (result.data.outcome === "created") {
      console.log(
        `Admin created: ${result.data.email} (id=${result.data.userId}) — total admins: ${admins}`,
      );
    } else {
      console.log(
        `Admin already exists: ${result.data.email} (id=${result.data.userId}) — no changes made`,
      );
    }
  } finally {
    await disconnectFromMongoDB();
  }
}

void main().catch((err: unknown) => {
  console.error("Admin init crashed:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
