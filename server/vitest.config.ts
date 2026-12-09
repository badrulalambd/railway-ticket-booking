import { defineConfig } from "vitest/config";

/**
 * Vitest config for the auth test suite (approved 2026-12-09 by the
 * stakeholder — docs/03 §9 test row).
 *
 * - tests/ is outside src/, so it is type-checked by tsconfig.test.json
 *   (npm run typecheck) and never compiled into dist/.
 * - fileParallelism is off: every file would otherwise spin up its own
 *   in-memory MongoDB and its own Better Auth instance.
 */
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    // First run may download the MongoDB binary (mongodb-memory-server).
    hookTimeout: 180_000,
    fileParallelism: false,
  },
});
