import { Router } from "express";
import trainController from "./train.controller.js";

export const trainRouter = Router();

trainRouter.get("/", trainController.getAllTrains);
