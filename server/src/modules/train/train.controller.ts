import type { Request, Response } from "express";
import trainService from "./train.service.js";

/**
 * LAYER: CONTROLLER — one handler per train endpoint (docs/03 §2.1).
 *
 * Handlers only shape responses: they delegate to train.service and map
 * its result codes to status codes. Role checks already happened in
 * middleware/auth.middleware.ts (requireAuth + requireRole("staff","admin")
 * on every mutating route) — nothing here trusts the client.
 *
 * Error envelope (same as the rest of the server):
 * `{ data: null, error: { code, message } }`.
 */

function sendError(res: Response, code: string, message: string): void {
  const status =
    code === "INVALID_TRAIN"
      ? 400
      : code === "TRAIN_NOT_FOUND"
        ? 404
        : code === "DUPLICATE_TRAIN_NUMBER"
          ? 409
          : 500;
  res.status(status).send({ data: null, error: { code, message } });
}

/** `GET /api/v1/train` — full catalogue (public read, unchanged). */
const getAllTrains = async (_req: Request, res: Response): Promise<void> => {
  const trains = await trainService.loadAllTrains();
  res.send({ data: trains });
};

/** `POST /api/v1/train` — create a train (staff/admin). */
const createTrain = async (req: Request, res: Response): Promise<void> => {
  const result = await trainService.createTrain(req.body);
  if (!result.ok) {
    sendError(res, result.code, result.message);
    return;
  }
  res.status(201).send({ data: result.data });
};

/** `PATCH /api/v1/train/:id` — full-form update (staff/admin). */
const updateTrain = async (req: Request, res: Response): Promise<void> => {
  const rawId = req.params.id;
  const targetId = typeof rawId === "string" ? rawId : "";
  const result = await trainService.updateTrain(targetId, req.body);
  if (!result.ok) {
    sendError(res, result.code, result.message);
    return;
  }
  res.status(200).send({ data: result.data });
};

/** `DELETE /api/v1/train/:id` — permanent delete (staff/admin). */
const deleteTrain = async (req: Request, res: Response): Promise<void> => {
  const rawId = req.params.id;
  const targetId = typeof rawId === "string" ? rawId : "";
  const result = await trainService.deleteTrain(targetId);
  if (!result.ok) {
    sendError(res, result.code, result.message);
    return;
  }
  res.status(200).send({ data: result.data });
};

export default {
  getAllTrains,
  createTrain,
  updateTrain,
  deleteTrain,
};
