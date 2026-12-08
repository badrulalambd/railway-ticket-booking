import { z } from "zod";

/**
 * Environment configuration — single source of truth (docs/03 §1, NA-18).
 *
 * Rules:
 *  - Fail fast: the process exits with a readable message if config is invalid.
 *  - Never echo secret values in error messages; only the key names.
 *  - Business rule values (hold TTL, booking window, OTP limits…) are NOT
 *    configured here — they are undecided and tracked as Q-5/Q-13 in
 *    docs/01-requirements.md §9 and docs/02-workflows-and-business-rules.md §10.
 */

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  /** API HTTP port. */
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  /**
   * MongoDB Atlas connection string — Atlas is the only supported backend
   * (stakeholder decision, 2026-12-08). Required with no default, so a missing
   * value fails fast with a readable message instead of silently pointing at a
   * localhost instance that does not exist.
   */
  MONGODB_URI: z
    .string()
    .min(1, "MONGODB_URI is required (MongoDB Atlas connection string)")
    .refine(
      (value) => value.startsWith("mongodb://") || value.startsWith("mongodb+srv://"),
      "MONGODB_URI must be a mongodb:// or mongodb+srv:// URI",
    ),
  /** Mongo driver server-selection timeout in ms — kept short so /api/v1/health reports fast. */
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: z.coerce.number().int().min(100).default(5000),
  /** Comma-separated allow-list of browser origins allowed to call the API. */
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:3000,http://127.0.0.1:3000")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  /** Log verbosity. */
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const keys = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    // Key names only — never the values (docs/03 §7 S-6, S-15).
    console.error(`[config] Invalid environment configuration -> ${keys}`);
    console.error("[config] See .env.example at the repository root.");
    process.exit(1);
  }
  return result.data;
}

export const env: Env = loadEnv();
