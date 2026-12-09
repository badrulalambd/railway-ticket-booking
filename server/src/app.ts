import express, { type Express, type Request, type Response } from "express";
import helmet from "helmet";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./config/auth.js";
import router from "./routes/index.js";

const app: Express = express();

// 1) Security headers first.
app.use(helmet());

// 2) CORS before the auth handler so Better Auth responses also carry the
//    CORS headers (the Next.js app runs on a different port: :3000).
//    credentials: true is required — the session lives in an HTTP-only cookie.
const allowedOrigins = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  ...(process.env.CORS_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
];
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow non-browser clients (curl, tests) and configured origins only.
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Origin ${origin} not allowed by CORS`));
      }
    },
    credentials: true,
  }),
);

// 3) Better Auth handler at its default base path — MUST come before
//    express.json(): body parsers consume the request stream, and the auth
//    handler parses its own body (Better Auth Express guide, Express 5
//    uses the {*splat} syntax).
app.all("/api/auth/{*any}", toNodeHandler(auth));

// 4) Body parsing for our own /api/v1 routes (after the auth handler).
app.use(express.json());

// Ekhane ami router ke '/api/v1' path e mount korchi, mane jei route gula router e define kora ache, segula '/api/v1' er sathe access kora jabe. For example, jei route gula router e ache, segula '/api/v1/train' and '/api/v1/availability' er sathe access kora jabe.
app.use("/api/v1", router);

app.get("/", (req: Request, res: Response) => {
  res.send("Hello, Server is running fine!");
});

// app.listen(4000);

export default app;
