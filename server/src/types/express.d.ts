import "express-serve-static-core";

/**
 * Express request augmentation: correlation id attached by `requestContext`
 * (docs/04 §1 — every error response carries `correlationId`).
 */
declare module "express-serve-static-core" {
  interface Request {
    correlationId?: string;
  }
}

export {};
