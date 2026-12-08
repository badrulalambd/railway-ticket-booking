import { env } from "../config/env.js";

/**
 * Minimal structured logger — no dependency (docs/03 §9 keeps deps minimal).
 * Emits one JSON object per line in production, human-readable in development.
 *
 * Hard rule: never log PII or secrets (docs/02 BR-43, docs/03 §7 S-8, BR-21).
 */

type Level = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<Level, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function emit(level: Level, message: string, context?: Record<string, unknown>): void {
  if (LEVEL_ORDER[level] < LEVEL_ORDER[env.LOG_LEVEL]) return;

  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: message,
    ...context,
  };

  const line =
    env.NODE_ENV === "production"
      ? JSON.stringify(entry)
      : `[${entry.ts}] ${level.toUpperCase()} ${message}${
          context ? ` ${JSON.stringify(context)}` : ""
        }`;

  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (message: string, context?: Record<string, unknown>) =>
    emit("debug", message, context),
  info: (message: string, context?: Record<string, unknown>) =>
    emit("info", message, context),
  warn: (message: string, context?: Record<string, unknown>) =>
    emit("warn", message, context),
  error: (message: string, context?: Record<string, unknown>) =>
    emit("error", message, context),
};
