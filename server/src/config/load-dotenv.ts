import { config as loadDotenv } from "dotenv";

/**
 * Environment file loading (stage requirement).
 *
 * Precedence (later files do NOT override earlier ones):
 *   1. <repo-root>/.env   — shared defaults (copy from .env.example)
 *   2. ./server/.env      — per-machine server overrides (git-ignored)
 *
 * Must be imported before `config/env.ts` (ESM imports execute in order).
 */
loadDotenv({ path: "../.env" });
loadDotenv({ path: ".env" });
