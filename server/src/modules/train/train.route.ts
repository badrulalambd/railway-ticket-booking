import { Router } from "express";
import trainController from "./train.controller.js";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";

/**
 * LAYER: ROUTE — paths + middleware wiring only (docs/03 §2.1).
 *
 * `GET /` stays public: search/browse flows read the catalogue.
 * Every mutation sits behind requireAuth + requireRole("staff", "admin")
 * — the API is the security boundary; the dashboard pages repeat the
 * same rule with RequireRole(["staff", "admin"]) as the UX layer.
 */
export const trainRouter = Router();

trainRouter.get("/", trainController.getAllTrains);

const manage = [requireAuth, requireRole("staff", "admin")];

trainRouter.post("/", ...manage, trainController.createTrain);
trainRouter.patch("/:id", ...manage, trainController.updateTrain);
trainRouter.delete("/:id", ...manage, trainController.deleteTrain);
