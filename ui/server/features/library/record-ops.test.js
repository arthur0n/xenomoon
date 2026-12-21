// record-ops in-process on temp libraries: new, amend, supersede, the refusals they throw, and a
// refused write leaving every file as it was.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as prettier from "prettier";
import YAML from "yaml";
import { RecordRefusal, amendRecord, createRecord, supersedeRecord } from "./record-ops.js";
import { renderRecord } from "./record-ops.text.js";

/** A fresh library; `domainRoot` null unless given. @param {string | null} [domainRoot] */
const fresh = (domainRoot = null) => ({
  root: mkdtempSync(path.join(tmpdir(), "record-ops-")),
  domainRoot,
});
/** @param {{ root: string, domainRoot: string | null }} lib @param {string} kind @param {string} slug */
const mk = (lib, kind, slug) =>
  createRecord(lib, { kind, slug, description: `The ${slug} verdict.`, by: "human:test" });
/** Every file under a root with its text. @param {string} root */
const snapshot = (root) =>
  Object.fromEntries(
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".md"))
      .map((f) => [f, readFileSync(path.join(root, f), "utf8")]),
  );
const read = (/** @type {string} */ root, /** @type {string} */ f) =>
  readFileSync(path.join(root, f), "utf8");

test("createRecord writes the skeleton and the kind index and prints nothing", (t) => {
  const lib = fresh();
  const logs = t.mock.method(console, "log");
  const errs = t.mock.method(console, "error");
  const { file, warnings } = mk(lib, "decisions", "use-x");
  assert.equal(file, path.join(lib.root, "decisions", "use-x.md"));
  assert.deepEqual(warnings, []);
  assert.match(read(lib.root, "decisions/use-x.md"), /^---\ntype: decisions\n[\s\S]*## Why/);
  assert.match(read(lib.root, "decisions/index.md"), /\(use-x\.md\) — The use-x verdict\./);
  assert.equal(logs.mock.callCount() + errs.mock.callCount(), 0);
});

test("createRecord writes the given sections, so the record is complete in one call", () => {
  const lib = fresh();
  createRecord(lib, {
    kind: "decisions",
    slug: "use-x",
    description: "Use X.",
    by: "human:test",
    sections: { why: "X is faster.", context: "Seen in a test.", rejected: "- Y: slower." },
  });
  assert.match(
    read(lib.root, "decisions/use-x.md"),
    /\n---\n\nUse X\.\n\n## Why\n\nX is faster\.\n\n## Context\n\nSeen in a test\.\n\n## Rejected\n\n- Y: slower\.\n\n## Consequences\n$/,
  );
});

test("createRecord throws a RecordRefusal on an existing slug and writes nothing", () => {
  const lib = fresh();
  mk(lib, "decisions", "use-x");
  const before = snapshot(lib.root);
  assert.throws(() => mk(lib, "decisions", "use-x"), {
    name: "Error",
    message: /decisions\/use-x\.md exists — amend or supersede it instead$/,
  });
  assert.throws(() => mk(lib, "decisions", "use-x"), RecordRefusal);
  assert.deepEqual(snapshot(lib.root), before);
});

test("createRecord refuses a root that is the domain library", () => {
  const root = mkdtempSync(path.join(tmpdir(), "record-ops-domain-"));
  assert.throws(() => mk({ root, domainRoot: root }, "decisions", "use-x"), {
    message: /is in the domain library, which an install reads and never writes — nothing written/,
  });
  assert.deepEqual(readdirSync(root), []);
});

test("amendRecord keeps the status, extends Rejected and logs the note", () => {
  const lib = fresh();
  mk(lib, "decisions", "use-x");
  const r = amendRecord(lib, { ref: "decisions/use-x", note: "scope grew", rejected: "use y" });
  assert.equal(r.target, "decisions/use-x");
  const text = read(lib.root, "decisions/use-x.md");
  assert.match(text, /status: draft/);
  assert.match(text, /## Rejected\n\n- use y\n/);
  assert.match(read(lib.root, "decisions/log.md"), /- \*\*Update\*\* use-x — scope grew\n/);
});

test("amendRecord without a challenge answer is refused", () => {
  const lib = fresh();
  mk(lib, "decisions", "use-x");
  assert.throws(() => amendRecord(lib, { ref: "decisions/use-x", note: "n" }), {
    message: /^a change must say what was rejected and what follows/,
  });
});

test("amendRecord --via links the carrying record to the target", () => {
  const lib = fresh();
  mk(lib, "decisions", "use-x");
  mk(lib, "findings", "x-is-slow");
  amendRecord(lib, {
    ref: "decisions/use-x",
    note: "n",
    via: "findings/x-is-slow",
    keepSections: true,
  });
  assert.match(read(lib.root, "findings/x-is-slow.md"), /x-xenomoon-amends: \[decisions\/use-x\]/);
});

test("supersedeRecord deprecates the old record and points it at the new one", () => {
  const lib = fresh();
  mk(lib, "decisions", "use-x");
  mk(lib, "decisions", "use-y");
  const r = supersedeRecord(lib, {
    oldRef: "decisions/use-x",
    newRef: "decisions/use-y",
    keepSections: true,
  });
  assert.deepEqual([r.old, r.next], ["decisions/use-x", "decisions/use-y"]);
  const old = read(lib.root, "decisions/use-x.md");
  assert.match(old, /status: deprecated/);
  assert.match(old, /superseded_by: \/decisions\/use-y\.md/);
  assert.match(read(lib.root, "decisions/log.md"), /use-x — superseded by decisions\/use-y/);
});

test("a write that fails its strict check leaves the library as it was", () => {
  const lib = fresh();
  mk(lib, "decisions", "use-x");
  mkdirSync(path.join(lib.root, "findings"));
  // A legacy carrier: no frontmatter, so the strict check fails after the target was prepared.
  writeFileSync(path.join(lib.root, "findings", "legacy.md"), "# legacy\n\nNo frontmatter.\n");
  const before = snapshot(lib.root);
  assert.throws(
    () =>
      amendRecord(lib, {
        ref: "decisions/use-x",
        note: "n",
        via: "findings/legacy",
        rejected: "z",
      }),
    {
      message:
        /^amend decisions\/use-x — nothing written; fix these first:\n {2}findings\/legacy: /,
    },
  );
  assert.deepEqual(snapshot(lib.root), before);
});

test("a rendered record passes prettier --check, with short tags and with tags long enough to wrap", async () => {
  const filepath = path.resolve(import.meta.dirname, "../../../../docs/library/decisions/use-x.md");
  const options = { ...(await prettier.resolveConfig(filepath)), filepath };
  const tag = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => `tag-number-${i}`);
  const long = ["short", `a-${"b".repeat(96)}`];
  for (const tags of [[], ["one", "two"], tag(6), tag(7), tag(9), long]) {
    const r = renderRecord({ kind: "decisions", slug: "use-x", description: "The verdict.", tags, sections: { why: "Said so." } }, "human:test", "2026-01-01T00:00:00.000Z"); // prettier-ignore
    assert.ok("text" in r, "refused" in r ? r.refused : "");
    assert.ok(await prettier.check(r.text, options), r.text);
  }
});

test("a rendered record with values real YAML needs quoted reads back equal in YAML and passes prettier", async () => {
  const filepath = path.resolve(import.meta.dirname, "../../../../docs/library/decisions/use-x.md");
  const options = { ...(await prettier.resolveConfig(filepath)), filepath };
  const odd = ["`code` first", "a: b", "keep text # not a comment", `say "hi"`, "it's", "C:\\dir\\x", "true", "42"]; // prettier-ignore
  const wrapped = [...odd, ...Array.from({ length: 6 }, (_, i) => `tag-number-${i}`)];
  for (const [i, title] of odd.entries()) {
    const tags = i === 0 ? wrapped : [title, "plain"];
    const rec = { kind: "decisions", slug: "use-x", title, description: "The verdict.", tags };
    const r = renderRecord(rec, "human:test", "2026-01-01T00:00:00.000Z");
    assert.ok("text" in r, "refused" in r ? r.refused : "");
    assert.partialDeepStrictEqual(YAML.parse(r.text.split("---\n")[1] ?? ""), { title, tags });
    assert.ok(await prettier.check(r.text, options), r.text);
  }
});
