// lint-layer-borders: each border refused with its message, each import form read, the allowed cases pass,
// and BORDER_DEBT matches the real files: each listed path is imported and crosses, nothing else crosses.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it, test } from "node:test";
import { Linter, RuleTester } from "eslint";
import { BORDER_DEBT, borderRule, layerBorders } from "./lint-layer-borders.js";

const ROOT = path.resolve(import.meta.dirname, "../../..");
/** @param {string} rel */
const at = (rel) => path.join(ROOT, rel);

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
});

tester.run("layer-borders", layerBorders, {
  valid: [
    {
      filename: at("ui/app/src/pages/hub/x.js"),
      code: `import { a } from "../../../../lib/a.js";`,
    },
    { filename: at("ui/server/core/x.js"), code: `export * from "../../lib/a.js";` },
    { filename: at("ui/lib/x.js"), code: `import "./b.js"; await import("./c.js");` },
    {
      filename: at("ui/lib/x.js"),
      code: 'const p = "../server/a.js"; await import(p); require(p); await import(`../server/${p}`);',
    },
    {
      filename: at("ui/lib/x.js"),
      code: `import React from "react"; import fs from "node:fs"; import "pkg/a.test.js";`,
    },
    {
      filename: at("ui/lib/issue-texts.test.js"),
      code: `import { DESIGN_LINES } from "../server/features/tasks/design-record.js";`,
    },
    { filename: at("ui/smoke-test.js"), code: `import "./server/a.js"; import "./app/src/a.js";` },
    {
      filename: at("ui/app/vite.config.js"),
      code: `import { FONTS_HREF } from "./src/core/fonts.js";`,
    },
    { filename: at("ui/lib/a.test.js"), code: `import { h } from "./b.test.js";` },
    {
      filename: at("ui/server/features/tasks/x.js"),
      code: `import { a } from "../../core/a.js"; export * from "../../core/http/b.js";`,
    },
    {
      filename: at("ui/server/start/x.js"),
      code: `import "../features/tasks/a.js"; import "../core/a.js";`,
    },
    {
      filename: at("ui/server/core/x.js"),
      code: `import "../start/install-features.js"; import "./a.js"; import "../../lib/a.js";`,
    },
    {
      filename: at("ui/server/core/first-boot.pause.test.js"),
      code: `import { setPause } from "../features/tasks/pause.js";`,
    },
  ],
  invalid: [
    {
      filename: at("ui/app/src/pages/hub/x.js"),
      code: `import { a } from "../../../../server/core/a.js";`,
      errors: [{ messageId: "page" }],
    },
    {
      filename: at("ui/app/src/pages/hub/X.jsx"),
      code: `import { a } from "../../../../server/a.js";\nexport const X = () => <p>{a}</p>;`,
      errors: [{ messageId: "page" }],
    },
    {
      filename: at("ui/server/core/x.js"),
      code: `import "../../app/src/core/a.js";`,
      errors: [
        {
          message:
            "The server serves the built page and never imports page code. Code both sides need lives in ui/lib.",
        },
      ],
    },
    {
      filename: at("ui/lib/x.js"),
      code: `export { a } from "../server/a.js";\nexport * from "../app/src/a.js";`,
      errors: [{ messageId: "lib" }, { messageId: "lib" }],
    },
    {
      filename: at("ui/lib/x.js"),
      code: 'await import("../server/a.js");\nawait import(`../app/src/a.js`);',
      errors: [{ messageId: "lib" }, { messageId: "lib" }],
    },
    {
      filename: at("ui/server/x.js"),
      code: 'require("../app/a.js");\nrequire(`../app/b.js`);',
      errors: [{ messageId: "server" }, { messageId: "server" }],
    },
    {
      filename: at("ui/server/core/x.test.js"),
      code: `import { a } from "../../app/src/a.js";`,
      errors: [{ messageId: "server" }],
    },
    {
      filename: at("ui/lib/new.test.js"),
      code: `import { a } from "../server/a.js";`,
      errors: [{ messageId: "lib" }],
    },
    {
      filename: at("ui/lib/x.js"),
      code: `import { h } from "./y.test.js";`,
      errors: [{ messageId: "testImport" }],
    },
    {
      filename: at("ui/lib/issue-texts.test.js"),
      code: `import { DESIGN_LINES } from "../server/features/tasks/design-record.js";\nimport { b } from "../server/b.js";`,
      errors: [{ messageId: "lib", line: 2 }],
    },
    {
      filename: at("ui/lib/x.mjs"),
      code: `import { a } from "../server/a.js";`,
      errors: [{ messageId: "lib" }],
    },
    {
      filename: at("ui/server/x.cjs"),
      code: `const a = require("../app/src/a.js");`,
      errors: [{ messageId: "server" }],
    },
    {
      filename: at("ui/server/core/x.js"),
      code: `import { isPaused } from "../features/tasks/pause.js";`,
      errors: [
        {
          message:
            "ui/server/core imports nothing from ui/server/features. Add the function to that feature's feature.js, its type to ui/server/core/feature-port.js, and call it through features().",
        },
      ],
    },
    {
      filename: at("ui/server/core/http/x.js"),
      code: 'export { a } from "../../features/hub/a.js";\nawait import(`../../features/tasks/b.js`);\nrequire("../../features/c.js");',
      errors: [
        { messageId: "coreToFeature" },
        { messageId: "coreToFeature" },
        { messageId: "coreToFeature" },
      ],
    },
    {
      filename: at("ui/server/core/first-boot.pause.test.js"),
      code: `import "../features/tasks/pause.js";\nimport "../features/tasks/tasks-store.js";`,
      errors: [{ messageId: "coreToFeature", line: 2 }],
    },
    {
      filename: at("ui/server/core/first-boot.js"),
      code: `import "../features/tasks/pause.js";`,
      errors: [{ messageId: "coreToFeature" }],
    },
  ],
});

const linter = new Linter({ cwd: ROOT });

/**
 * The rule reports for one real file under a given debt list; a parse error fails.
 * @param {string} rel
 * @param {string} text
 * @param {Record<string, string[]>} debt
 */
function reports(rel, text, debt) {
  /** @type {import("eslint").Linter.Config[]} */
  const config = [
    {
      files: ["**/*.js"],
      plugins: { xenomoon: { rules: { "layer-borders": borderRule(debt) } } },
      rules: { "xenomoon/layer-borders": "error" },
    },
  ];
  const messages = linter.verify(text, config, at(rel));
  assert.deepEqual(
    messages.filter((m) => m.fatal),
    [],
    `${rel} did not parse`,
  );
  return messages.filter((m) => m.ruleId === "xenomoon/layer-borders");
}

test("BORDER_DEBT matches the real files: every listed path crosses, nothing unlisted does", () => {
  for (const [rel, specifiers] of Object.entries(BORDER_DEBT)) {
    assert.ok(fs.existsSync(at(rel)), `${rel} is gone: remove it from BORDER_DEBT`);
    const text = fs.readFileSync(at(rel), "utf8");
    assert.deepEqual(
      reports(rel, text, BORDER_DEBT),
      [],
      `${rel} crosses with a path not on its list`,
    );
    // With no debt, every crossing is reported; each listed path must sit in one reported statement.
    const lines = text.split("\n");
    const crossing = reports(rel, text, {}).map((m) =>
      lines.slice(m.line - 1, m.endLine ?? m.line).join("\n"),
    );
    for (const specifier of specifiers) {
      assert.ok(
        crossing.some((s) => s.includes(`"${specifier}"`) || s.includes(`\`${specifier}\``)),
        `${rel} no longer crosses with ${specifier}: remove it from BORDER_DEBT`,
      );
    }
  }
});
