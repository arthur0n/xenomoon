// Records CLI under OKF v0.3 (#76) and the #73 gaps: `new --audience`, cross-kind supersede,
// `migrate --v03 [--dry-run]`, the folder in the strict check, `search --status` checked. Every
// test runs the CLI as a process against a temp library; nothing touches the real library folders.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cli, lib, mk as mkRecord } from "./library-records-test-support.js";

/** `new` of a stable record. @param {string} root @param {string[]} args */
const mk = (root, args) => {
  mkRecord(root, ["--status", "stable", ...args]);
};

/** @param {string} root @param {string} rel */
const read = (root, rel) => readFileSync(path.join(root, rel), "utf8");
/** @param {string} root @param {string} rel @param {(t: string) => string} f */
const edit = (root, rel, f) => {
  writeFileSync(path.join(root, rel), f(read(root, rel)));
};

test("new --audience client writes x-xenomoon-audience; an unknown audience is refused", () => {
  const root = lib();
  mk(root, ["decisions", "a", "--description", "A.", "--audience", "client"]);
  assert.match(read(root, "decisions/a.md"), /\nx-xenomoon-audience: client\n/);
  assert.doesNotMatch(read(root, "decisions/a.md"), /^audience:/m);
  const r = cli(root, ["new", "decisions", "b", "--description", "B.", "--audience", "all"]);
  assert.equal(r.code, 1);
  assert.ok(r.err.includes("x-xenomoon-audience `all` is not one of internal|client"), r.err);
});

test("supersede across kinds writes superseded_by from the library root; check passes", () => {
  const root = lib();
  mk(root, ["decisions", "old", "--description", "Old."]);
  mk(root, ["findings", "new", "--description", "New."]);
  const r = cli(root, ["supersede", "decisions/old", "findings/new", "--keep-sections"]);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, "decisions/old.md"), /\nsuperseded_by: \/findings\/new\.md\n/);
  assert.equal(cli(root, ["check"]).code, 0);
});

test("amend --via a record still carrying the v0.2 amends key is refused, nothing written", () => {
  const root = lib();
  mk(root, ["decisions", "a", "--description", "A."]);
  mk(root, ["decisions", "b", "--description", "B."]);
  edit(root, "decisions/b.md", (t) => t.replace("\ntags:", "\namends: [a]\ntags:"));
  const before = [read(root, "decisions/a.md"), read(root, "decisions/b.md")];
  const r = cli(root, [
    "amend",
    "decisions/a",
    "--note",
    "n",
    "--via",
    "decisions/b",
    "--keep-sections",
  ]);
  assert.equal(r.code, 1);
  assert.ok(
    r.err.includes("decisions/b: OKF v0.2 key `amends`: rewrite the record to v0.3"),
    r.err,
  );
  assert.deepEqual([read(root, "decisions/a.md"), read(root, "decisions/b.md")], before);
});

test("#73 gap a: amend and supersede pass the folder: a type other than the folder is refused", () => {
  const root = lib();
  mk(root, ["decisions", "a", "--description", "A."]);
  mk(root, ["decisions", "b", "--description", "B."]);
  edit(root, "decisions/a.md", (t) => t.replace("type: decisions", "type: findings"));
  const before = read(root, "decisions/a.md");
  const am = cli(root, ["amend", "decisions/a", "--note", "n", "--keep-sections"]);
  assert.equal(am.code, 1);
  assert.ok(am.err.includes("`type` `findings` is not the folder name `decisions`"), am.err);
  const su = cli(root, ["supersede", "decisions/b", "decisions/a", "--keep-sections"]);
  assert.equal(su.code, 1);
  assert.ok(su.err.includes("is not the folder name `decisions`"), su.err);
  assert.equal(read(root, "decisions/a.md"), before);
});

test("#73 gap c: search --status with an unknown word exits 1 naming the allowed ones", () => {
  const root = lib();
  const r = cli(root, ["search", "--status", "accepted"]);
  assert.equal(r.code, 1);
  assert.ok(r.err.includes("unknown status `accepted` (allowed: draft|stable|deprecated)"), r.err);
  assert.equal(cli(root, ["search", "--status", "stable"]).code, 0);
});

/** A v0.2 root: `new` supersedes `old` and carries `audience`. @returns {string} */
function v02Root() {
  const root = lib();
  mk(root, ["decisions", "old", "--description", "Old.", "--status", "deprecated"]);
  mk(root, ["decisions", "new", "--description", "New."]);
  edit(root, "decisions/new.md", (t) =>
    t.replace("\ntags:", "\nsupersedes: [old]\naudience: client\ntags:"),
  );
  return root;
}

test("migrate --v03 --dry-run prints each change and writes nothing", () => {
  const root = v02Root();
  const before = [read(root, "decisions/old.md"), read(root, "decisions/new.md")];
  const r = cli(root, ["migrate", "--v03", "--dry-run"]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /decisions\/old\.md: superseded_by: \/decisions\/new\.md added/);
  assert.match(r.out, /decisions\/new\.md: .*audience → x-xenomoon-audience/);
  assert.match(r.out, /dry run: nothing written/);
  assert.deepEqual([read(root, "decisions/old.md"), read(root, "decisions/new.md")], before);
});

test("migrate --v03 writes v0.3; the check passes; a second run changes nothing", () => {
  const root = v02Root();
  const r = cli(root, ["migrate", "--v03"]);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, "decisions/old.md"), /\nsuperseded_by: \/decisions\/new\.md\n/);
  assert.doesNotMatch(read(root, "decisions/new.md"), /^(supersedes|audience):/m);
  assert.equal(cli(root, ["check"]).code, 0);
  assert.match(cli(root, ["migrate", "--v03"]).out, /0 files to change/);
});

test("migrate --v03 with a link to a missing record exits 1 and writes nothing", () => {
  const root = v02Root();
  edit(root, "decisions/new.md", (t) => t.replace("supersedes: [old]", "supersedes: [gone]"));
  const before = read(root, "decisions/new.md");
  const r = cli(root, ["migrate", "--v03"]);
  assert.equal(r.code, 1);
  assert.ok(r.err.includes("supersedes `gone`, which is not in the library"), r.err);
  assert.equal(read(root, "decisions/new.md"), before);
});

test("migrate --dry-run without --v03 is refused", () => {
  const r = cli(lib(), ["migrate", "--dry-run"]);
  assert.equal(r.code, 1);
  assert.ok(r.err.includes("--dry-run goes with migrate --v03"), r.err);
});
