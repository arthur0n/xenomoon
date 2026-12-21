// `x-xenomoon-held-by` through the records CLI (#199): `new --held-by` writes it in one of three
// forms and refuses any other (exit 1, no file); `search --held-by` keeps one class.
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { cli, lib as newLib, mk } from "./library-records-test-support.js";

/** @type {string[]} */
const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});
/** A temp library root, removed after the file's tests. */
const lib = () => {
  const d = newLib();
  made.push(d);
  return d;
};

/** `new findings <slug>` args with a why, plus `extra`. @param {string} slug @param {string[]} extra */
const rec = (slug, extra = []) => [
  "findings",
  slug,
  "--description",
  `The ${slug} rule.`,
  "--why",
  "It broke once.",
  ...extra,
];

test("new --held-by writes x-xenomoon-held-by in each of its three forms", () => {
  const root = lib();
  // A value holding `: ` is quoted, so real YAML reads it as the one string (#224).
  /** @type {[string, string, string][]} */
  const forms = [
    ["a", "structure", "structure"],
    ["b", "check: lint-layer-borders", '"check: lint-layer-borders"'],
    ["c", "text: needs reading the case", '"text: needs reading the case"'],
  ];
  for (const [slug, v, line] of forms) {
    mk(root, rec(slug, ["--held-by", v]));
    const text = readFileSync(path.join(root, "findings", `${slug}.md`), "utf8");
    assert.ok(text.split("\n").includes(`x-xenomoon-held-by: ${line}`), text);
  }
  assert.equal(cli(root, ["check"]).code, 0);
});

test("new --held-by outside the three forms is refused with exit 1 and no file", () => {
  const root = lib();
  for (const v of ["maybe", "check:", "text: ", "Check: lint", "structure: x"]) {
    const r = cli(root, ["new", ...rec("bad", ["--held-by", v]), "--by", "human:test"]);
    assert.equal(r.code, 1, `${v}: ${r.out}`);
    assert.match(r.err, /--held-by/);
    assert.equal(existsSync(path.join(root, "findings", "bad.md")), false, v);
  }
});

test("a record without --held-by has no key and stays valid", () => {
  const root = lib();
  mk(root, rec("plain"));
  const text = readFileSync(path.join(root, "findings", "plain.md"), "utf8");
  assert.doesNotMatch(text, /x-xenomoon-held-by/);
  assert.equal(cli(root, ["check"]).code, 0);
});

test("search --held-by keeps only the records of that class; one without the key is in none", () => {
  const root = lib();
  mk(root, rec("by-structure", ["--held-by", "structure"]));
  mk(root, rec("by-check", ["--held-by", "check: gate"]));
  mk(root, rec("by-text", ["--held-by", "text: human judgment"]));
  mk(root, rec("no-key"));
  for (const cls of ["structure", "check", "text"]) {
    const r = cli(root, ["search", "--held-by", cls]);
    assert.equal(r.code, 0, r.err);
    const slugs = [...r.out.matchAll(/findings\/([a-z-]+)/g)].map((m) => m[1]);
    assert.deepEqual(slugs, [`by-${cls}`]);
  }
  assert.match(cli(root, ["search"]).out, /no-key/);
});

test("search --held-by with an unknown class is refused with exit 1", () => {
  const r = cli(lib(), ["search", "--held-by", "check: gate"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /unknown --held-by/);
});
