import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { logger } from "../lib/logger.js";
import { AppError } from "../shared/errors/AppError.js";

/**
 * Centralized error handling (stage requirement).
 *
 * Express 5 forwards rejected promises from route handlers here, so async
 * routes need no wrapper. Invariants:
 *  - Only AppError-shaped responses ever reach a client.
 *  - Every response carries `correlationId` for support (docs/04 §1).
 *  - Unknown errors are logged in full server-side, rendered generically
 *    (docs/03 §7 S-11/S-15).
 */

/** Attaches a correlation id to every request/response. */
export function requestContext(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header("x-correlation-id");
  const id = incoming && incoming.length <= 64 ? incoming : randomUUID();
  req.correlationId = id;
  res.setHeader("X-Correlation-Id", id);
  next();
}

/** 404 for unmatched routes — shaped like every other error. */
export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, "NOT_FOUND", `Route not found: ${req.method} ${req.path}`));
}

function toErrorResponse(
  error: unknown,
  correlationId: string,
): {
  status: number;
  body: {
    error: { code: string; message: string; details?: unknown; correlationId: string };
  };
} {
  if (error instanceof AppError) {
    return {
      status: error.statusCode,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
          correlationId,
        },
      },
    };
  }

  if (error instanceof ZodError) {
    return {
      status: 400,
      body: {
        error: {
          code: "VALIDATION_FAILED",
          message: "Validation failed",
          details: error.issues.map((issue) => ({
            field: issue.path.join("."),
            issue: issue.message,
          })),
          correlationId,
        },
      },
    };
  }

  // Mongo duplicate-key (unique index guard) — docs/03 §3.4.
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  ) {
    return {
      status: 409,
      body: {
        error: {
          code: "DUPLICATE_KEY",
          message: "The resource already exists.",
          correlationId,
        },
      },
    };
  }

  return {
    status: 500,
    body: {
      error: {
        code: "INTERNAL",
        message: "Something went wrong. Please try again.",
        correlationId,
      },
    },
  };
}

export function errorHandler(
  error: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const correlationId = req.correlationId ?? "unknown";

  if (!(error instanceof AppError) && !(error instanceof ZodError)) {
    logger.error("unhandled_error", {
      correlationId,
      method: req.method,
      path: req.path,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  } else {
    logger.warn("request_rejected", {
      correlationId,
      method: req.method,
      path: req.path,
      reason: error instanceof AppError ? error.code : "VALIDATION_FAILED",
    });
  }

  const { status, body } = toErrorResponse(error, correlationId);
  if (res.headersSent) return;
  res.status(status).json(body);
}
