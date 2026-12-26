// A big change cut in parts for the security review (#276), over throwaway git repos from mkdtemp:
// no Claude is started here; the parts, their temp commits and the line count are checked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildParts, DIFF, MAX_PART, parseDiff, repoFreeEnv, uncovered } from "./security-review.parts.js"; // prettier-ignore

// No user or system git config reaches the throwaway repos (signing, hooks, templates).
process.env.GIT_CONFIG_GLOBAL = os.devNull;
process.env.GIT_CONFIG_NOSYSTEM = "1";

/** @param {string} dir @param {string[]} args */
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: repoFreeEnv(process.env) }); // prettier-ignore
/** @param {string} dir @param {string} name @param {string | Buffer} text */
function write(dir, name, text) {
  mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  writeFileSync(path.join(dir, name), text);
}
/** @param {string} dir @param {string} msg */
function commit(dir, msg) {
  git(dir, "add", "-A");
  git(dir, "commit", "--quiet", "-m", msg);
  return git(dir, "rev-parse", "HEAD").trim();
}

/** @param {number} n @param {(i: number) => string} line */
const lines = (n, line) => Array.from({ length: n }, (_, i) => `${line(i)}\n`).join("");

/** A repo with a base commit and a big change on top: many small edits in one file (so the
 * shown diff's context makes a cut part too big and it is cut again), one big new file in one
 * hunk, a binary file changed, a rename, a deletion, a file without a last newline; and a no-
 * checkout clone of it. @param {import("node:test").TestContext} t */
function bigChange(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "secrev-parts-"));
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const dir = path.join(root, "work");
  git(root, "init", "--quiet", "-b", "main", dir);
  git(dir, "config", "user.name", "alpha");
  git(dir, "config", "user.email", "alpha@example.invalid");
  write(
    dir,
    "src/many.js",
    lines(2000, (i) => `export const v${i} = ${i};`),
  );
  write(dir, "img.bin", Buffer.from([0, 1, 2, 3, 0, 9]));
  write(
    dir,
    "old/name.js",
    lines(40, (i) => `export const r${i} = "alpha-app ${i}";`),
  );
  write(
    dir,
    "gone.js",
    lines(30, (i) => `export const g${i} = ${i};`),
  );
  write(dir, "tail.js", "export const t = 1;");
  const base = commit(dir, "base");
  write(dir, "src/many.js", lines(2000, (i) => (i % 4 ? `export const v${i} = ${i};` : `export const v${i} = ${i} + 1;`))); // prettier-ignore
  write(
    dir,
    "src/new.js",
    lines(900, (i) => `export const n${i} = "made-up padding line ${i}";`),
  );
  write(dir, "img.bin", Buffer.from([0, 1, 2, 3, 0, 8, 7]));
  rmSync(path.join(dir, "old", "name.js"));
  write(
    dir,
    "new/name.js",
    lines(40, (i) => `export const r${i} = "alpha-app ${i}";`),
  );
  rmSync(path.join(dir, "gone.js"));
  write(dir, "tail.js", "export const t = 2;\nexport const u = 3;");
  const head = commit(dir, "big change");
  const clone = path.join(root, "clone");
  git(root, "clone", "--quiet", "--no-checkout", dir, clone);
  /** @type {import("./security-review.parts.js").CloneGit} */
  const inClone = (args) => git(clone, ...args);
  return { dir, clone, base, head, inClone };
}

test("a big change is cut in parts of at most 20000 characters; each pair of temp commits shows only its part; together they are the change", (t) => {
  const { clone, base, head, inClone } = bigChange(t);
  const { full, parts } = buildParts(inClone, clone, base, head);
  assert.ok(git(clone, ...DIFF, base, head).length > 2 * MAX_PART);
  assert.ok(parts.length >= 3, `${parts.length} parts`);
  let prev = base;
  for (const p of parts) {
    assert.ok(p.text.length <= MAX_PART, `a part of ${p.text.length} characters`);
    assert.equal(p.before, prev);
    assert.equal(git(clone, ...DIFF, p.before, p.after), p.text);
    prev = p.after;
  }
  assert.equal(git(clone, "rev-parse", `${prev}^{tree}`), git(clone, "rev-parse", `${head}^{tree}`)); // prettier-ignore
  assert.equal(
    uncovered(
      full,
      parts.map((p) => p.text),
    ),
    "",
  );
  // The binary file, both sides of the rename, the deletion and the big new file are each in a part.
  const heads = new Set(parts.flatMap((p) => parseDiff(p.text).map((f) => f.head)));
  for (const f of ["img.bin", "old/name.js", "new/name.js", "gone.js", "src/new.js", "tail.js"])
    assert.ok(heads.has(`diff --git a/${f} b/${f}`), f);
  // The big new file (one hunk of 900 lines) is itself cut by lines.
  assert.ok(parts.filter((p) => p.text.includes("diff --git a/src/new.js")).length >= 2);
});

test("a changed line or a file in no finished part, or a part not run, is named; nothing passes", (t) => {
  const { clone, base, head, inClone } = bigChange(t);
  const { full, parts } = buildParts(inClone, clone, base, head);
  const texts = parts.map((p) => p.text);
  // A part not run.
  for (let i = 0; i < texts.length; i++)
    assert.match(
      uncovered(
        full,
        texts.filter((_, j) => j !== i),
      ),
      /is in no finished part/,
    );
  // One changed line lost from a part.
  const withNew = texts.findIndex((x) => x.includes("made-up padding line 450"));
  const lost = texts.map((x, i) => (i === withNew ? x.replace(/^\+.*made-up padding line 450";\n/m, "") : x)); // prettier-ignore
  assert.equal(uncovered(full, lost), "a changed line of a/src/new.js b/src/new.js is in no finished part"); // prettier-ignore
  // A whole file lost (the binary one: it has no changed lines, only its file).
  const noBin = texts.map((x) => x.replace(/diff --git a\/img\.bin[^]*?differ\n/, ""));
  assert.equal(uncovered(full, noBin), "the file a/img.bin b/img.bin is in no finished part");
});
