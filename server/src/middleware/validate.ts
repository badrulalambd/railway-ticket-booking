import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { ZodType } from "zod";
import { AppError } from "../shared/errors/AppError.js";

/**
 * Zod validation at the HTTP boundary (docs/03 §7 S-1, NA-18).
 * Parses (never merely checks) so downstream code only ever sees typed,
 * validated data — unknown input is rejected, never mass-assigned (S-1).
 */
function validate<T>(schema: ZodType<T>, value: unknown, source: "body" | "query"): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const details = result.error.issues.map((issue) => ({
      field: issue.path.join(".") || "(root)",
      issue: issue.message,
    }));
    throw AppError.validation(`Invalid request ${source}`, details);
  }
  return result.data;
}

export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      req.body = validate(schema, req.body, "body");
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Express 5's `req.query` is a getter, so the parsed result is stored
 * alongside the request and read back with `getQuery(req)`.
 */
export function validateQuery<T>(schema: ZodType<T>): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const parsed = validate(schema, req.query, "query");
      validatedQueries.set(req, parsed);
      next();
    } catch (error) {
      next(error);
    }
  };
}

const validatedQueries = new WeakMap<Request, unknown>();

export function getQuery<T>(req: Request): T {
  const value = validatedQueries.get(req);
  if (value === undefined) {
    // Programming error: validateQuery was not applied to this route.
    throw new Error(`No validated query for ${req.method} ${req.path}`);
  }
  return value as T;
}
