import type { Request, Response } from "express";
import bookingService from "./booking.service.js";

/**
 * LAYER: CONTROLLER — shapes one HTTP response per call (docs/03 §2.1).
 * No queries and no business rules here: the handler delegates to the
 * service and maps its result union to a status code. The admin-side
 * booking list lives in modules/admin (it composes this module's
 * service — AM-1).
 *
 * The server has no centralized error middleware, so error envelopes are
 * built directly — same shape as middleware/auth.middleware.ts:
 * `{ data: null, error: { code, message } }`.
 */

function sendError(res: Response, code: string, message: string): void {
  // Only input-validation failures are the client's fault; anything else
  // is a server fault and must not leak details.
  const status = code === "INVALID_QUERY" ? 400 : 500;
  res.status(status).send({ data: null, error: { code, message } });
}

/** `GET /api/v1/bookings` — the signed-in passenger's own bookings. */
const listOwn = async (req: Request, res: Response): Promise<void> => {
  // requireAuth guarantees this; the guard keeps the handler fail-closed
  // if it is ever wired up without that middleware.
  if (!req.user) {
    res.status(401).send({
      data: null,
      error: { code: "UNAUTHORIZED", message: "Authentication required" },
    });
    return;
  }

  const result = await bookingService.listOwnBookings(req.user, req.query);
  if (!result.ok) {
    sendError(res, result.code, result.message);
    return;
  }

  res.status(200).send({ data: result.data.items, meta: result.data.meta });
};

export default {
  listOwn,
};
