/**
 * Application error taxonomy (docs/04 §1 error envelope).
 * Only `AppError` is ever rendered to a client; anything else becomes a
 * generic 500 INTERNAL without leaking internals (docs/03 §7 S-11/S-15).
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Array<{ field: string; issue: string }>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Array<{ field: string; issue: string }>,
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }

  static notFound(message = "Resource not found"): AppError {
    return new AppError(404, "NOT_FOUND", message);
  }

  static forbidden(message = "Not permitted"): AppError {
    return new AppError(403, "FORBIDDEN_ROLE", message);
  }

  static unauthorized(message = "Authentication required"): AppError {
    return new AppError(401, "AUTH_REQUIRED", message);
  }

  static conflict(code: string, message: string): AppError {
    return new AppError(409, code, message);
  }

  static validation(
    message: string,
    details: Array<{ field: string; issue: string }>,
  ): AppError {
    return new AppError(400, "VALIDATION_FAILED", message, details);
  }
}
