/**
 * @file eslint.config.js - Flat Configuration for Adminium Frontend
 *
 * Configures ESLint v10 flat config using `@eslint/js` and `typescript-eslint`.
 *
 * @rules
 * - `@typescript-eslint/no-unused-vars`: Warns on unused variables except those prefixed with `_`.
 * - `@typescript-eslint/no-explicit-any`: Disabled to allow dynamic Tauri IPC payloads.
 * - `no-console`: Disabled to preserve browser & webview developer diagnostic logging.
 */

import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["src-tauri/target/**", "dist/**", "node_modules/**", "releases/**"],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        window: "readonly",
        document: "readonly",
        console: "readonly",
        alert: "readonly",
        performance: "readonly",
        HTMLSelectElement: "readonly",
        HTMLButtonElement: "readonly",
        HTMLInputElement: "readonly",
        HTMLElement: "readonly",
        HTMLTableSectionElement: "readonly",
        CanvasRenderingContext2D: "readonly",
        HTMLCanvasElement: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        requestAnimationFrame: "readonly",
        cancelAnimationFrame: "readonly",
        process: "readonly",
        __dirname: "readonly",
        require: "readonly",
        module: "readonly",
      },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/explicit-module-boundary-types": "off",
      "@typescript-eslint/no-require-imports": "off",
      "no-console": "off",
      "no-undef": "off",
    },
  }
);
