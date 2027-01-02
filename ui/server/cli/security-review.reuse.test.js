// A part that did not change is not reviewed again (#345): saved by its content, rebuilt as the same
// group first, its findings' lines moved with their hunks. Throwaway git repos and a fake Claude only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gitIn, readRecord, recordPath } from "./security-review.js";
import { securityReview } from "./security-review.cli.js";
import { BRANCH, commit, deps, made, partIn, repo, sh, stream, write } from "./security-review.fixture.js"; // prettier-ignore

const MEDIUM = { code: 0, stdout: stream([made("medium")]) };

/** @param {import("node:test").TestContext} t */
function repoFor(t) {
  const r = repo();
  t.after(() => {
    rmSync(r.root, { recursive: true, force: true });
  });
  return r;
}

/** `n` made-up code lines of file `name`. @param {string} name @param {number} n */
const lines = (name, n) =>
  Array.from({ length: n }, (_, i) => `export const ${name}_${i} = 'made-up padding line';\n`).join(""); // prettier-ignore

/** The saved record of the branch's commit. @param {string} dir */
function recordOf(dir) {
  const sha = sh(dir, "rev-parse", BRANCH);
  const rec = readRecord(recordPath(gitIn(dir), sha), sha);
  assert.ok(rec && rec !== "broken");
  return rec;
}

/** A new commit of the same content. @param {string} dir */
const sameContent = (dir) => sh(dir, "commit", "--quiet", "--amend", "-m", "same content, new commit"); // prettier-ignore

test("the same content reviewed again is not sent to Claude; one changed file: only its part runs, the result holds every part's finding", async (t) => {
  const { dir } = repoFor(t);
  for (const f of ["a", "b", "c"]) write(dir, `${f}.js`, lines(f, 260));
  commit(dir, "three files");
  const first = deps(dir, MEDIUM);
  assert.equal((await securityReview(first.d, BRANCH)).code, 0);
  assert.equal(first.calls.length, 3);
  sameContent(dir);
  const again = deps(dir, MEDIUM);
  assert.equal((await securityReview(again.d, BRANCH)).code, 0);
  assert.equal(again.calls.length, 0, "no part changed");
  assert.equal(recordOf(dir).findings.length, 3);
  write(dir, "b.js", lines("b", 260).replace("b_7 = 'made-up", "b_7 = 'changed"));
  commit(dir, "one line of b");
  const one = deps(dir, MEDIUM);
  assert.equal((await securityReview(one.d, BRANCH)).code, 0);
  assert.equal(one.calls.length, 1);
  assert.match(one.calls.map(partIn).join(""), /b_7 = 'changed/);
  assert.equal(recordOf(dir).findings.length, 3, "the reused parts' findings are kept");
});

test("packing rebuilds the saved groups first and packs the rest around them", async (t) => {
  const { dir } = repoFor(t);
  for (const f of ["a", "b", "c", "d", "e"]) write(dir, `${f}.js`, lines(f, 130));
  commit(dir, "five files");
  const first = deps(dir, MEDIUM);
  assert.equal((await securityReview(first.d, BRANCH)).code, 0);
  assert.equal(first.calls.length, 3, "[a b] [c d] [e]");
  // a grows: packed afresh it would be [a] [b c] [d e]; rebuilt: [a] [b] [c d] [e].
  write(dir, "a.js", lines("a", 230));
  commit(dir, "a grows");
  const next = deps(dir, MEDIUM);
  assert.equal((await securityReview(next.d, BRANCH)).code, 0);
  const texts = next.calls.map(partIn);
  assert.equal(texts.length, 2, texts.map((x) => x.slice(0, 80)).join("\n"));
  assert.ok(
    texts.every((x) => !/[cde]_\d/.test(x)),
    "[c d] and [e] are reused",
  );
  assert.equal(recordOf(dir).findings.length, 4);
});

test("a change that only moves lines (hunk line numbers, index lines) is reused, and the finding's line moves with its code", async (t) => {
  const { dir } = repoFor(t);
  sh(dir, "checkout", "--quiet", "main");
  write(dir, "x.js", lines("x", 30));
  commit(dir, "x");
  sh(dir, "push", "--quiet", "origin", "main");
  sh(dir, "checkout", "--quiet", BRANCH);
  sh(dir, "rebase", "--quiet", "main");
  write(dir, "x.js", lines("x", 30).replace("x_19 = 'made-up", "x_19 = 'ours"));
  commit(dir, "line 20");
  const at20 = { code: 0, stdout: stream([{ ...made("high"), file: "x.js", line: 20 }]) };
  const first = deps(dir, at20);
  await securityReview(first.d, BRANCH);
  assert.equal(recordOf(dir).findings[0]?.line, 20);
  sh(dir, "checkout", "--quiet", "main");
  write(dir, "x.js", `${lines("top", 10)}${lines("x", 30)}`);
  commit(dir, "ten lines above");
  sh(dir, "push", "--quiet", "origin", "main");
  sh(dir, "checkout", "--quiet", BRANCH);
  sh(dir, "rebase", "--quiet", "main");
  const next = deps(dir, at20);
  await securityReview(next.d, BRANCH);
  assert.equal(next.calls.length, 0, "the same change, moved: reused");
  const f = recordOf(dir).findings[0];
  assert.equal(f?.line, 30);
  assert.equal(f.reason, undefined, "a reused high stays open");
});

test("a file that is not text: another content at the same path is reviewed again, the same content is reused", async (t) => {
  const { dir } = repoFor(t);
  write(dir, "app.js", "export const a = 'bin';\n");
  writeFileSync(path.join(dir, "blob.dat"), Buffer.from([0, 1, 2, 3, 0, 9]));
  commit(dir, "binary");
  const d1 = deps(dir, MEDIUM);
  await securityReview(d1.d, BRANCH);
  sameContent(dir);
  const d2 = deps(dir, MEDIUM);
  await securityReview(d2.d, BRANCH);
  assert.equal(d2.calls.length, 0);
  writeFileSync(path.join(dir, "blob.dat"), Buffer.from([0, 1, 2, 3, 0, 8]));
  sh(dir, "commit", "--quiet", "-a", "--amend", "-m", "other binary content");
  const d3 = deps(dir, MEDIUM);
  await securityReview(d3.d, BRANCH);
  assert.equal(d3.calls.length, 1);
});

test("a saved part file that does not parse is ignored: that part is reviewed and saved again", async (t) => {
  const { dir } = repoFor(t);
  write(dir, "app.js", lines("p", 600));
  commit(dir, "big");
  const d1 = deps(dir, MEDIUM);
  await securityReview(d1.d, BRANCH);
  const parts = path.join(path.dirname(recordPath(gitIn(dir), sh(dir, "rev-parse", BRANCH))), "parts"); // prettier-ignore
  const files = readdirSync(parts).filter((f) => !f.startsWith("groups-"));
  assert.ok(files.length >= 2);
  writeFileSync(path.join(parts, files[0] ?? ""), "{ not json");
  sameContent(dir);
  const d2 = deps(dir, MEDIUM);
  assert.equal((await securityReview(d2.d, BRANCH)).code, 0);
  assert.equal(d2.calls.length, 1);
  sameContent(dir);
  const d3 = deps(dir, MEDIUM);
  await securityReview(d3.d, BRANCH);
  assert.equal(d3.calls.length, 0, "saved again");
});

test("a part shown in pieces is not reused: the same text with a real line break where the pieces were cut is reviewed", async (t) => {
  const { dir } = repoFor(t);
  const one = `// ${"c".repeat(20000)}PIECES_MARK();`;
  const half = Math.ceil(one.length / 2);
  write(dir, "long.js", `${one}\n`);
  commit(dir, "one long line");
  const d1 = deps(dir, MEDIUM);
  assert.equal((await securityReview(d1.d, BRANCH)).code, 0);
  assert.ok(d1.calls.map(partIn).join("").includes("PIECES_MARK"));
  write(dir, "long.js", `${one.slice(0, half)}\n${one.slice(half)}\n`);
  sh(dir, "commit", "--quiet", "-a", "--amend", "-m", "two lines");
  const d2 = deps(dir, MEDIUM);
  assert.equal((await securityReview(d2.d, BRANCH)).code, 0);
  assert.ok(d2.calls.length >= 1, "reviewed, not reused");
  assert.ok(d2.calls.map(partIn).join("").includes("PIECES_MARK"));
});

test("the key keeps a file's mode and drops only its blob ids: a symlink and a regular file with the same edit differ", async () => {
  const { keyText } = await import("./security-review.parts.reuse.js");
  const diff = (/** @type {string} */ ids, /** @type {string} */ mode) => `diff --git a/x b/x\nindex ${ids} ${mode}\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n`; // prettier-ignore
  const a = "1".repeat(40);
  const b = "2".repeat(40);
  assert.equal(keyText(diff(`${a}..${b}`, "100644")), keyText(diff(`${b}..${a}`, "100644")));
  assert.notEqual(keyText(diff(`${a}..${b}`, "100644")), keyText(diff(`${a}..${b}`, "120000")));
});
