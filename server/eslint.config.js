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
      "no-console": ["error", { allow: ["error", "log", "dir", "info", "warn"] }],
      eqeqeq: ["error", "always"],
      "prefer-const": "error",
    },
  },
  {
    // Bare boot and CLI scripts are the only places allowed to write to
    // stdout (no logger exists yet — lib/ is empty until it is implemented).
    files: ["src/index.ts", "src/scripts/**"],
    rules: { "no-console": "off" },
  },
);
