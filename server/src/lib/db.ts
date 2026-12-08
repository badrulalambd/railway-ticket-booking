import { MongoClient, type Db, type MongoClientOptions } from "mongodb";
import { env } from "../config/env.js";
import { logger } from "./logger.js";

/**
 * MongoDB connection — official native driver (APPROVED DEVIATION, see
 * docs/03-architecture-and-database.md §4 amendment: Mongoose removed at the
 * stakeholder's instruction on 2026-12-08).
 *
 * Consequences of not using an ODM (documented, not hidden):
 *  - Validation lives ONLY at the boundary in Zod (docs/03 §4, D-3) — the
 *    driver inserts exactly what services hand it.
 *  - Indexes are created explicitly and idempotently (`createIndex`) by the
 *    module that owns the collection, when that module is introduced — they
 *    are no longer inferred from schemas. No collections exist yet at this
 *    initialization stage.
 *  - Collections are addressed by name via `getDb()`; no model layer.
 *
 * Startup policy: the HTTP server starts even if Atlas is unreachable, so
 * probes/monitoring can observe the failure. `/api/v1/health` reports the real state.
 */

export type DbStatus = "disconnected" | "connecting" | "connected" | "error";

let client: MongoClient | null = null;
let status: DbStatus = "disconnected";
let lastError: string | null = null;
let connecting: Promise<void> | null = null;

export function getDbState(): { status: DbStatus; error: string | null } {
  return { status, error: lastError };
}

/** Database handle for the configured connection string. Null until connected. */
export function getDb(): Db | null {
  if (status !== "connected" || client === null) return null;
  return client.db();
}

export async function connectDatabase(): Promise<void> {
  if (connecting) return connecting;

  status = "connecting";
  const options: MongoClientOptions = {
    serverSelectionTimeoutMS: env.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
    // Modest pool for a single API process — revisit with a measured load (Q-8).
    maxPoolSize: 10,
    retryWrites: true,
  };

  const nextClient = new MongoClient(env.MONGODB_URI, options);
  connecting = nextClient
    .connect()
    .then(() => {
      client = nextClient;
      status = "connected";
      lastError = null;
      logger.info("mongodb.connected", { uri: redactUri(env.MONGODB_URI) });
    })
    .catch((error: unknown) => {
      status = "error";
      lastError = error instanceof Error ? error.message : String(error);
      // Connection string may embed credentials — redact before logging (S-6/S-8).
      logger.error("mongodb.connection_failed", {
        uri: redactUri(env.MONGODB_URI),
        error: lastError,
      });
      void nextClient.close().catch(() => undefined);
    })
    .finally(() => {
      connecting = null;
    });

  return connecting;
}

export async function disconnectDatabase(): Promise<void> {
  const current = client;
  client = null;
  status = "disconnected";
  if (current) await current.close().catch(() => undefined);
}

/** Strip userinfo and query string from a connection URI before logging. */
function redactUri(uri: string): string {
  try {
    const parsed = new URL(uri);
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    return parsed.toString();
  } catch {
    // mongodb:// URIs without a parseable shape still contain credentials.
    return uri.replace(/\/\/[^@]*@/, "//<redacted>@");
  }
}
