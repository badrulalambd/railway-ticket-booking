import type { Request, Response } from "express";
import adminService from "./admin.service.js";

/**
 * LAYER: CONTROLLER — one handler per admin endpoint (docs/03 §2.1).
 *
 * Handlers only shape responses: they delegate to admin.service (which
 * composes the owning modules' services) and map its result union to a
 * status code. Role checks already happened in
 * middleware/auth.middleware.ts — nothing here trusts the client.
 *
 * Error envelope (same as the rest of the server):
 * `{ data: null, error: { code, message } }`.
 */

function sendError(res: Response, code: string, message: string): void {
  const status =
    code === "INVALID_ROLE" || code === "INVALID_QUERY"
      ? 400
      : code === "USER_NOT_FOUND"
        ? 404
        : code === "LAST_ADMIN"
          ? 409
          : 500;
  res.status(status).send({ data: null, error: { code, message } });
}

/** `GET /api/v1/admin/users` — every account, for the users table. */
const listUsers = async (_req: Request, res: Response): Promise<void> => {
  const result = await adminService.listUsers();
  if (!result.ok) {
    sendError(res, result.code, result.message);
    return;
  }
  res.status(200).send({ data: result.data });
};

/** `PATCH /api/v1/admin/users/:id/role` — `{ role: passenger|staff|admin }`. */
const changeUserRole = async (req: Request, res: Response): Promise<void> => {
  const role = (req.body as { role?: unknown } | undefined)?.role;

  // Shape check here (400 for a missing body); value validation and all
  // business rules live in the service.
  if (typeof role !== "string" || role.trim() === "") {
    res.status(400).send({
      data: null,
      error: {
        code: "INVALID_ROLE",
        message: "A role string is required in the request body",
      },
    });
    return;
  }

  const rawId = req.params.id;
  const targetId = typeof rawId === "string" ? rawId : "";
  const result = await adminService.changeUserRole(targetId, role);
  if (!result.ok) {
    sendError(res, result.code, result.message);
    return;
  }
  res.status(200).send({ data: result.data });
};

/** `GET /api/v1/admin/bookings` — every booking, with `?state&page&limit`. */
const listBookings = async (req: Request, res: Response): Promise<void> => {
  const result = await adminService.listBookings(req.query);
  if (!result.ok) {
    sendError(res, result.code, result.message);
    return;
  }
  res.status(200).send({ data: result.data.items, meta: result.data.meta });
};

export default {
  listUsers,
  changeUserRole,
  listBookings,
};
