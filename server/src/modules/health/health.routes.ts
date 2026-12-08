import { Router } from "express";
import type { Request, Response } from "express";
import { getDbState } from "../../lib/db.js";

/**
 * Health check (stage requirement; docs/03 NA-10 observability).
 *
 * GET /api/v1/health  (there is deliberately no root alias — verified
 * 2026-12-08: `GET /health` returns the standard 404 envelope)
 *  - 200 when the process is alive AND the database connection is up
 *  - 503 when the database is down/unreachable, with the reason surfaced
 *
 * No authentication: probes must never require a session. The payload exposes
 * no configuration, no URIs and no credentials.
 */
export function createHealthRouter(): Router {
  const router = Router();

  const handler = (_req: Request, res: Response): void => {
    const db = getDbState();
    const healthy = db.status === "connected";

    res.status(healthy ? 200 : 503).json({
      status: healthy ? "ok" : "degraded",
      checks: {
        database: {
          status: db.status,
          // Only a message, never the connection string (S-6).
          error: db.error,
        },
      },
      uptimeSec: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  };

  router.get("/health", handler);
  return router;
}
