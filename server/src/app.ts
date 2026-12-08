import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { env } from "./config/env.js";
import {
  errorHandler,
  notFoundHandler,
  requestContext,
} from "./middleware/errorHandler.js";
import { createHealthRouter } from "./modules/health/health.routes.js";

/**
 * Express application assembly (docs/03 §2.1, §7.3 fixed middleware order):
 *
 *   request-id → helmet → cors → body limits → routes → 404 → error mapper
 *
 * No routes carry business logic yet — the booking feature modules are
 * intentionally NOT implemented at this stage.
 */
export function createApp(): Express {
  const app = express();

  app.disable("x-powered-by");
  // Behind a reverse proxy in deployment (docs/03 §1.3).
  if (env.NODE_ENV === "production") app.set("trust proxy", 1);

  app.use(requestContext);
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        // Non-browser callers (curl, server-to-server) have no Origin header.
        if (!origin) return callback(null, true);
        callback(null, env.CORS_ORIGINS.includes(origin));
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    }),
  );
  app.use(express.json({ limit: "100kb" }));
  app.use(express.urlencoded({ extended: false, limit: "100kb" }));

  // --- Health check -------------------------------------------------------
  app.use("/api/v1", createHealthRouter());
  app.get("/", (_req, res) => {
    res.status(200).json({ name: "railway-ticket-booking-api", version: "0.1.0" });
  });

  // --- Error funnel -------------------------------------------------------
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
