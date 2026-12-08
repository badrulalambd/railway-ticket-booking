import "./config/load-dotenv.js";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { connectDatabase, disconnectDatabase, getDbState } from "./lib/db.js";
import { logger } from "./lib/logger.js";

/**
 * Server bootstrap.
 *
 * Start-up policy (docs/03 §1.3, §8 R-B):
 *  - The HTTP listener starts regardless of database availability so health
 *    probes and monitoring can observe a broken database (503, not a crash).
 *  - The MongoDB connection attempt runs concurrently with a short
 *    server-selection timeout.
 *  - SIGTERM/SIGINT trigger a graceful shutdown.
 */
async function main(): Promise<void> {
  const app = createApp();

  const server = app.listen(env.PORT, () => {
    logger.info("server.listening", {
      port: env.PORT,
      env: env.NODE_ENV,
      originAllowList: env.CORS_ORIGINS.length,
    });
  });

  // Database connect is attempted but does NOT gate the listener.
  await connectDatabase();
  const db = getDbState();
  if (db.status !== "connected") {
    logger.warn("server.started_without_database", { dbStatus: db.status });
  }

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("server.shutdown_started", { signal });

    server.close(() => {
      void disconnectDatabase()
        .catch(() => undefined)
        .finally(() => {
          logger.info("server.shutdown_complete");
          process.exit(0);
        });
    });

    // Force-exit guard so a stuck connection cannot hang the process.
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  process.on("unhandledRejection", (reason) => {
    logger.error("process.unhandled_rejection", {
      error: reason instanceof Error ? reason.message : String(reason),
    });
  });
}

main().catch((error: unknown) => {
  logger.error("server.bootstrap_failed", {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
