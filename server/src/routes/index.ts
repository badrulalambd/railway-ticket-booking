import { Router } from "express";
import { trainRouter } from "../modules/train/train.route.js";
import { availablityRouter } from "../modules/availability/availability.route.js";

const router = Router();
router.use('/train', trainRouter);
router.use('/availability', availablityRouter);

export default router;