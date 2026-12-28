// weekly-health.js runs as a copy inside other projects (#258): their eslint has no node globals.
// Linted here with a plain config (eslint's recommended rules only, no globals), it must give
// no error and no warning.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import js from "@eslint/js";
import { ESLint } from "eslint";

const FILE = fileURLToPath(new URL("./weekly-health.js", import.meta.url));

test("weekly-health.js passes a plain eslint config: no error, no warning", async () => {
  const eslint = new ESLint({
    cwd: path.dirname(FILE),
    overrideConfigFile: true,
    overrideConfig: [
      js.configs.recommended,
      {
        languageOptions: { ecmaVersion: "latest", sourceType: "module" },
        linterOptions: { reportUnusedDisableDirectives: "warn" },
      },
    ],
  });
  const [result] = await eslint.lintFiles([FILE]);
  const found = (result?.messages ?? []).map((m) => `${m.line}: ${m.ruleId ?? "-"} ${m.message}`);
  assert.deepEqual(found, []);
});
