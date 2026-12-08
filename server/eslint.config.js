import js from "@eslint/js";
import tseslint from "typescript-eslint";

/**
 * ESLint flat config for the API server (docs/03 NA-18).
 * Type-aware linting can be enabled later if it keeps CI fast.
 */
export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**", "coverage/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.ts"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { fixStyle: "inline-type-imports" },
      ],
      "no-console": ["error", { allow: ["error"] }],
      eqeqeq: ["error", "always"],
      "prefer-const": "error",
    },
  },
  {
    // The structured logger is the single place allowed to write to stdout.
    files: ["src/lib/logger.ts"],
    rules: { "no-console": "off" },
  },
);
