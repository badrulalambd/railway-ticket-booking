import express, { type Request, type Response } from "express";

export const availablityRouter = express.Router({ caseSensitive: true, strict: true });

availablityRouter.get("/", (req: Request, res: Response) => {
  res.send("Sever is running fine! This is the availability route.");
});

availablityRouter.get("/events", (req: Request, res: Response) => {
  res.send("Events - Sever is running fine! This is the availability route.");
});

// mount the router on an app
// app.use('/calendar', availablityRouter);
