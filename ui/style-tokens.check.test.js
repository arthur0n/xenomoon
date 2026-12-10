// style-tokens.check.js: pure functions on strings, the script as a child process on a temp tree.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { cssDeclared, cssReads, jsDeclared, undeclaredReads } from "./style-tokens.check.js";

const MSG =
  "is read and never declared: declare it in ui/app/src/core/tokens.css or use a token that exists";

/**
 * Findings for one sheet `a.css` against the names the given texts declare.
 * @param {string} css
 * @param {{ css?: string, js?: string }} [from]
 */
function check(css, from = {}) {
  const declared = new Set([...cssDeclared(from.css ?? ""), ...jsDeclared(from.js ?? "")]);
  return undeclaredReads([{ path: "a.css", text: css }], declared);
}

describe("undeclaredReads", () => {
  test("a read of an undeclared name fails with the exact message, fallback or not", () => {
    assert.deepEqual(check(".a {\n  color: var(--ghost, #fff);\n}"), [
      `a.css:2  var(--ghost) ${MSG}`,
    ]);
  });

  test("a `--name:` declaration in a stylesheet declares it", () => {
    assert.deepEqual(check(".a { color: var(--x) }", { css: ":root {\n  --x: red;\n}" }), []);
  });

  test("an @property declares it", () => {
    const css = "@property --x { syntax: '<color>'; inherits: true; initial-value: red; }";
    assert.deepEqual(check(".a { color: var(--x) }", { css }), []);
  });

  test("a quoted JS string or a template piece declares it; a var(--x) read in a template does not", () => {
    assert.deepEqual(
      check(".a { color: var(--x) }", { js: 'el.style.setProperty("--x", c);' }),
      [],
    );
    assert.deepEqual(check(".a { color: var(--x) }", { js: "({ '--x': c })" }), []);
    assert.deepEqual(check(".a { color: var(--x) }", { js: "const s = `--x: ${c}`;" }), []);
    assert.equal(check(".a { color: var(--x) }", { js: "const s = `color: var(--x)`;" }).length, 1);
  });

  test("a commented-out var(--x) is not a use, and line numbers stay true", () => {
    assert.deepEqual(cssReads("/* var(--x)\n */\n.a { color: var(--y) }"), [
      { name: "--y", line: 3 },
    ]);
  });

  test("a commented-out JS setter declares nothing", () => {
    const js =
      '// el.style.setProperty("--x", "red");\n/* "--x" */\nconst u = "http://a"; // "--x"';
    assert.equal(check(".a { color: var(--x) }", { js }).length, 1);
    assert.deepEqual(
      check(".a { color: var(--x) }", { js: 'el.style.setProperty("--x", "red");' }),
      [],
    );
  });
});

test("the script exits 1 listing a finding and 0 when clean", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "style-tokens-check-"));
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    for (const f of ["styles.check.js", "style-tokens.check.js"]) {
      fs.mkdirSync(path.join(root, "ui/app/src/core"), { recursive: true });
      fs.copyFileSync(path.join(here, f), path.join(root, "ui", f));
    }
    fs.writeFileSync(path.join(root, "ui/app/src/core/tokens.css"), ":root { --x: red; }\n");
    fs.writeFileSync(path.join(root, "ui/app/src/core/a.css"), ".a { color: var(--x); }\n");
    const run = () =>
      spawnSync(process.execPath, [path.join(root, "ui/style-tokens.check.js")], {
        encoding: "utf8",
      });

    const clean = run();
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.match(clean.stdout, /^ok /);

    fs.appendFileSync(path.join(root, "ui/app/src/core/a.css"), ".b { color: var(--ghost); }\n");
    const dirty = run();
    assert.equal(dirty.status, 1, dirty.stdout + dirty.stderr);
    assert.equal(dirty.stdout, `ui/app/src/core/a.css:2  var(--ghost) ${MSG}\n`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
