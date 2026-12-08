// styles.check.js: shapes the check refuses instead of skipping, attribute blanking, the lexical JS witness.
// Pure calls on small strings; one tiny temp tree proves checkStyles carries the findings.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkStyles,
  RUNTIME,
  selectorNames,
  staleRuntime,
  unreadRules,
  unusedSelectors,
} from "./styles.check.js";

const NOT_READ = "is not read by ui/styles.check.js:";

/** @param {string} css */
const names = (css) => selectorNames(css).map((s) => s.kind + s.name);

/** @param {string} body the builder file text; returns the stale findings for prefix `pre-` */
const stale = (body) => staleRuntime([{ prefix: "pre-", files: ["b.js"] }], { "b.js": body });

test("a rule nested in a style rule is refused with file and line, and its names are not read", () => {
  const css = ":root {\n & .ghost { color: red }\n}";
  assert.deepEqual(unreadRules("a.css", css), [
    `a.css:2 — a rule nested inside a style rule ${NOT_READ} write the rule without nesting`,
  ]);
  assert.deepEqual(names(css), []);
});

test("an unknown at-rule with a block is refused naming the at-rule and both lists", () => {
  const got = unreadRules("a.css", ".a {}\n@scope (body) { .ghost { color: red } }");
  assert.equal(got.length, 1, got.join("\n"));
  assert.ok(got[0]?.startsWith(`a.css:2 — the at-rule @scope ${NOT_READ} `), got[0]);
  assert.match(got[0] ?? "", /add the at-rule to GROUP_AT \(its block holds rules\) or SKIP_AT /);
});

test("an escaped selector name is refused with its line", () => {
  assert.deepEqual(unreadRules("a.css", ".ok {}\n.\\67 host { color: red }"), [
    `a.css:2 — an escaped selector name ${NOT_READ} write the name without escapes`,
  ]);
});

test("@media with a rule, @keyframes, @font-face and a backslash in a declaration string are not refused", () => {
  const css = [
    "@media (min-width: 1px) { .m { a: b } }",
    "@keyframes k { from { a: b } to { a: c } }",
    '@font-face { font-family: "F"; src: url(f.woff2) }',
    '.q::before { content: "\\201C" }',
  ].join("\n");
  assert.deepEqual(unreadRules("a.css", css), []);
  assert.deepEqual(names(css), [".m", ".q"]);
});

test("checkStyles reports the refusals of a stylesheet it walks", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "styles-unread-"));
  try {
    fs.mkdirSync(path.join(root, "ui/app"), { recursive: true });
    fs.writeFileSync(path.join(root, "ui/a.css"), ".a {\n  & .b {}\n}\n@scope (x) { .c {} }\n");
    fs.writeFileSync(path.join(root, "ui/app/m.js"), "'a'\n");
    const got = checkStyles(root, []);
    assert.ok(
      got.includes(
        `ui/a.css:2 — a rule nested inside a style rule ${NOT_READ} write the rule without nesting`,
      ),
      got.join("\n"),
    );
    assert.ok(
      got.some((f) => f.startsWith(`ui/a.css:4 — the at-rule @scope ${NOT_READ} `)),
      got.join("\n"),
    );
    assert.equal(got.length, 2, got.join("\n"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a quoted ] or class text inside an attribute selector yields no name, in double and single quotes", () => {
  assert.deepEqual(names('button[data-x="].ghost"] { a: b }'), []);
  assert.deepEqual(names("button[data-x='].ghost'] { a: b }"), []);
  assert.deepEqual(names('button[data-x="].ghost"] .real { a: b }'), [".real"]);
  assert.deepEqual(names('a[href="x"] .k { a: b }'), [".k"]);
});

test("a selector after a multi-line string and a multi-line comment reports its true line", () => {
  const css = '/* one\n two */\n.a { content: "l1\\\nl2\\\nl3"; }\n.late {}';
  assert.deepEqual(selectorNames(css), [
    { kind: ".", name: "a", line: 3 },
    { kind: ".", name: "late", line: 6 },
  ]);
  assert.deepEqual(unreadRules("a.css", '.a { content: "x\\\ny"; }\n:root {\n & .n {}\n}'), [
    `a.css:4 — a rule nested inside a style rule ${NOT_READ} write the rule without nesting`,
  ]);
});

test("the RUNTIME witness stays live when // sits in a string or a template", () => {
  assert.deepEqual(stale('const url = "//"; const c = `pre-${x}`;'), []);
  assert.deepEqual(stale("const u = 'http://x'; const c = `pre-${x}`;"), []);
  assert.deepEqual(stale("const c = `http://a pre-${x}`;"), []);
});

test("the RUNTIME witness is stale when it sits only in a line or block comment", () => {
  for (const body of [
    "const label = 1;// pre-${x}",
    "label:// pre-${x}\nconst c = 1;",
    "/* pre-${x} */",
    "/*\n pre-${x}\n*/ const c = 1;",
  ]) {
    const got = stale(body);
    assert.equal(got.length, 1, `${JSON.stringify(body)} -> ${got.join("\n")}`);
    assert.ok(got[0]?.includes("b.js no longer holds pre-${ outside comments"), got[0]);
  }
});

test("CSS comment marks inside strings do not hide a selector; real comments still do", () => {
  const css = '.used { content: "/*"; }\n.ghost { content: "*/"; }';
  assert.deepEqual(selectorNames(css), [
    { kind: ".", name: "used", line: 1 },
    { kind: ".", name: "ghost", line: 2 },
  ]);
  const got = unusedSelectors([{ path: "a.css", text: css }], ["used"], []);
  assert.equal(got.length, 1, got.join("\n"));
  assert.ok(got[0]?.startsWith("a.css:2 — .ghost is named by no page source"), got[0]);
  assert.deepEqual(names("/* .fake */ .real {}"), [".real"]);
  assert.deepEqual(names("/* don't */ .x {}"), [".x"]);
});

test("a RUNTIME entry naming a file that is not .js is refused, even when its text holds the prefix", () => {
  const got = staleRuntime([{ prefix: "pre-", files: ["b.jsx", "ok.js"] }], {
    "b.jsx": "`pre-${x}`",
    "ok.js": "`pre-${x}`",
  });
  assert.equal(got.length, 1, got.join("\n"));
  assert.ok(got[0]?.includes("b.jsx is not a .js file"), got[0]);
  assert.ok(got[0]?.includes("builds pre-…"), got[0]);
  assert.ok(!got[0]?.includes("ok.js"), got[0]);
});

test("the real RUNTIME list names only .js files", () => {
  const files = RUNTIME.flatMap((r) => r.files);
  assert.ok(files.length > 0);
  for (const f of files) assert.ok(f.endsWith(".js"), `${f} is not a .js file`);
});

test("an attribute selector with an unquoted value yields no name", () => {
  assert.deepEqual(names("a[data-kind=.fake] {}"), []);
  assert.deepEqual(names("a[data-kind=.fake] .real {}"), [".real"]);
});

test("the script run on a tree whose only problem is an unread shape exits 1, prints it, prints no ok line", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "styles-unread-run-"));
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    /** @type {Record<string, string>} */
    const files = {
      "ui/styles.check.js": fs.readFileSync(path.join(here, "styles.check.js"), "utf8"),
      "ui/a.css": ".a { & .b {} }\n",
      "ui/app/src/main.js": "'a'\n",
    };
    for (const e of RUNTIME)
      for (const f of e.files) files[f] = `${files[f] ?? ""}\`${e.prefix}\${x}\`;\n`;
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), text);
    }
    const run = spawnSync(process.execPath, [path.join(root, "ui/styles.check.js")], {
      encoding: "utf8",
    });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, /^ui\/a\.css:1 — a rule nested inside a style rule /m);
    assert.equal(run.stdout.trim().split("\n").length, 1, run.stdout);
    assert.doesNotMatch(run.stdout, /^ok /m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("an unterminated CSS comment is refused at its opening line, and the rules before it are still read", () => {
  const css = ".a {}\n.b {}\n/* unterminated\n.ghost {}";
  assert.deepEqual(unreadRules("x.css", css), [
    `x.css:3 — a comment opened here is never closed, so the rest of the file ${NOT_READ} close the comment`,
  ]);
  assert.deepEqual(selectorNames(css), [
    { kind: ".", name: "a", line: 1 },
    { kind: ".", name: "b", line: 2 },
  ]);
  assert.deepEqual(unreadRules("x.css", ".a {}\n.b {}\n/* closed */\n.c {}"), []);
});

test("an unterminated CSS string is refused at its opening line; a quoted /* is neither a comment nor a finding", () => {
  const css = '.a { content: "x }\n.ghost {}';
  assert.deepEqual(unreadRules("x.css", css), [
    `x.css:1 — a string opened here is never closed, so the rest of the file ${NOT_READ} close the string`,
  ]);
  assert.deepEqual(names(css), [".a"]);
  assert.deepEqual(unreadRules("x.css", '.a { content: "/*"; }\n.b {}'), []);
});

test("a RUNTIME entry with no builder file, or no files list at all, is refused; a live .js witness is not", () => {
  const refusal =
    "ui/styles.check.js RUNTIME — pre- names no builder file: name the .js file that builds pre-…, or remove the entry";
  assert.deepEqual(staleRuntime([{ prefix: "pre-", files: [] }], {}), [refusal]);
  // `files` is required by RuntimeEntry; the check also takes an entry without it, so the test casts.
  const noFiles = /** @type {import("./styles.check.js").RuntimeEntry} */ (
    /** @type {unknown} */ ({ prefix: "pre-" })
  );
  assert.deepEqual(staleRuntime([noFiles], {}), [refusal]);
  assert.deepEqual(
    staleRuntime([{ prefix: "pre-", files: ["b.js"] }], { "b.js": "`pre-${x}`" }),
    [],
  );
});

test("a RUNTIME entry with an empty prefix is refused with the empty-prefix message and nothing else", () => {
  assert.deepEqual(staleRuntime([{ prefix: "", files: ["b.js"] }], { "b.js": "`${x}`" }), [
    "ui/styles.check.js RUNTIME — an entry has an empty prefix: it would exempt every name; give the entry the prefix its builder file builds, or remove the entry",
  ]);
});
