// Flat-config ESLint: plain JS (type-checked via tsconfig `checkJs` + JSDoc),
// React only in ui/app/ (.jsx + JSDoc, built by Vite), no path aliases.
//
// Two file groups, logic vs view:
//   - node + lib + smoke-test  → strict size limits
//   - ui/app/src/ (the browser pages, .js + .jsx) → relaxed per-function limits,
//     since components are verbose the way DOM-building code is.
// Both groups share the full rule set (style + type-aware strictness).

import js from "@eslint/js";
import tsPlugin from "typescript-eslint";
import globals from "globals";
import { layerBorders } from "./ui/server/cli/lint-layer-borders.js";
import { chatEntries } from "./ui/server/cli/lint-chat-entries.js";

/** The repo's own eslint rules (one plugin object, so each config block that names it is the same). */
const xenomoon = { rules: { "layer-borders": layerBorders, "chat-entries": chatEntries } };

const sharedRules = {
  // Code style — hard errors
  "no-debugger": "error",
  "no-duplicate-imports": "error",
  "prefer-const": "error",
  // Empty catch is a deliberate best-effort idiom here (localStorage / JSON
  // parse that may legitimately fail and is fine to ignore).
  "no-empty": ["error", { allowEmptyCatch: true }],

  // Unused vars — `_`-prefixed args/vars and caught errors are intentional.
  "no-unused-vars": "off",
  "@typescript-eslint/no-unused-vars": [
    "error",
    { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
  ],

  // Type-aware — promises / thenables
  "@typescript-eslint/no-floating-promises": "error",
  "@typescript-eslint/no-misused-promises": "error",
  "@typescript-eslint/await-thenable": "error",

  // Type-aware — strictness
  "@typescript-eslint/no-explicit-any": "error",
  "@typescript-eslint/no-non-null-assertion": "error",
  "@typescript-eslint/consistent-type-imports": ["error", { prefer: "type-imports" }],
  "@typescript-eslint/no-unnecessary-type-assertion": "error",
  "@typescript-eslint/no-base-to-string": "error",
  "@typescript-eslint/restrict-template-expressions": "error",
  "@typescript-eslint/no-confusing-void-expression": "error",
  "@typescript-eslint/switch-exhaustiveness-check": "error",
  "@typescript-eslint/prefer-nullish-coalescing": "error",
  "@typescript-eslint/prefer-optional-chain": "error",
  "@typescript-eslint/no-unsafe-assignment": "error",
  "@typescript-eslint/no-unsafe-call": "error",
  "@typescript-eslint/no-unsafe-member-access": "error",
  "@typescript-eslint/no-unsafe-return": "error",
  "@typescript-eslint/no-unsafe-argument": "error",
};

// Logic-side limits — small files, small functions.
const nodeLimits = {
  "max-lines": ["error", { max: 500, skipBlankLines: true, skipComments: true }],
  "max-lines-per-function": ["error", { max: 100, skipBlankLines: true, skipComments: true }],
  "max-params": ["error", 8],
  "max-depth": ["error", 6],
  complexity: ["error", 15],
};

// View-side limits — relaxed per-function size + complexity for the
// verbose DOM-building view layer.
const viewLimits = {
  "max-lines": ["error", { max: 500, skipBlankLines: true, skipComments: true }],
  "max-lines-per-function": ["error", { max: 250, skipBlankLines: true, skipComments: true }],
  "max-params": ["error", 8],
  "max-depth": ["error", 6],
  complexity: ["error", 25],
};

export default [
  // vendor/ holds gitignored third-party plugins (e.g. codex-plugin-cc, cloned by
  // `npm run codex:setup`) — not our code, never linted to our rules.
  // .claude/workflows/ holds Workflow DSL scripts (module-level `export` + top-level `return`
  // + runtime-injected globals) that no standard parser can lint; the rest of .claude/ IS linted.
  // ui/app/dist/ is Vite build output (npm run build:hub), not source.
  { ignores: ["node_modules/", "logs/", "vendor/", ".claude/workflows/", "ui/app/dist/"] },
  js.configs.recommended,

  // Node side — server, shared lib, smoke test, and *.check.js scripts run with
  // bare node. stdout logging is the product.
  {
    files: [
      "ui/server/**/*.js",
      "ui/lib/**/*.js",
      "ui/smoke-test.js",
      "ui/jsx-test-loader.js",
      "ui/*.check.js",
      "ui/*.check.test.js",
      "ui/app/vite.config.js",
    ],
    languageOptions: {
      parser: tsPlugin.parser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.node },
    },
    plugins: { "@typescript-eslint": tsPlugin.plugin },
    rules: { ...sharedRules, ...nodeLimits, "no-console": "off" },
  },

  // node:test files — `test(...)` returns a promise the runner owns; awaiting or
  // void-ing every call is pure noise, so relax the floating-promise rule here only.
  {
    files: ["ui/**/*.test.js"],
    rules: { "@typescript-eslint/no-floating-promises": "off" },
  },

  // Browser side — the hub and project pages (React .jsx + .js under ui/app/src/, bundled by Vite).
  {
    files: ["ui/app/src/**/*.{js,jsx}"],
    languageOptions: {
      parser: tsPlugin.parser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.browser },
    },
    plugins: { "@typescript-eslint": tsPlugin.plugin },
    rules: { ...sharedRules, ...viewLimits, "no-console": ["error", { allow: ["warn", "error"] }] },
  },

  // One home for page requests: a page source calls ui/app/src/core/request.js, never `fetch(` itself
  // (seven data files once carried their own copy). Tests fake fetch, so they are not covered.
  {
    files: ["ui/app/src/**/*.{js,jsx}"],
    ignores: ["ui/app/src/**/*.test.{js,jsx}", "ui/app/src/core/request.js"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...[
          "CallExpression[callee.name='fetch']",
          "CallExpression[callee.property.name='fetch']",
          "MemberExpression[computed=true][property.value='fetch']",
        ].map((selector) => ({
          selector,
          message: "Send the request through ui/app/src/core/request.js (request or postJSON).",
        })),
      ],
    },
  },
  // The global `fetch` is not named either (an alias or a default parameter would pass the rule above).
  // The hub's row request (pages/hub/hub-api.js) hands it to its own timeout code, so it is exempt here only.
  {
    files: ["ui/app/src/**/*.{js,jsx}"],
    ignores: [
      "ui/app/src/**/*.test.{js,jsx}",
      "ui/app/src/core/request.js",
      "ui/app/src/pages/hub/hub-api.js",
    ],
    rules: {
      "no-restricted-globals": [
        "error",
        {
          name: "fetch",
          message: "Use pageFetch of ui/app/src/core/request.js, not the global fetch.",
        },
      ],
    },
  },

  // node:test files in .jsx — the same relaxed floating-promise rule as ui/**/*.test.js. It sits after
  // the browser block because that block's sharedRules would switch the rule back on.
  {
    files: ["ui/app/src/**/*.test.jsx"],
    rules: { "@typescript-eslint/no-floating-promises": "off" },
  },

  // Layer borders: who may import whom is the LAYERS table in ui/server/cli/lint-layer-borders.js.
  {
    files: ["ui/{app,server,lib}/**/*.{js,jsx,mjs,cjs}"],
    plugins: { xenomoon },
    rules: { "xenomoon/layer-borders": "error" },
  },
  // One way into the page's chat (#176): only addEntry (ui/app/src/core/chat-entries.js) adds a chat
  // entry; ui/server/cli/lint-chat-entries.js refuses any other write to a chat list.
  {
    files: ["ui/app/src/**/*.{js,jsx}"],
    ignores: ["ui/app/src/**/*.test.{js,jsx}", "ui/app/src/core/chat-entries.js"],
    plugins: { xenomoon },
    rules: { "xenomoon/chat-entries": "error" },
  },
];
