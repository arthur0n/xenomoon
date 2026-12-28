// A big change cut in parts for the security review (#276), over throwaway git repos from mkdtemp:
// no Claude is started here; the parts, their temp commits and the line count are checked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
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
 * checkout clone of it. */
function bigChange() {
  const root = testTempDir("secrev-parts-");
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
  write(dir, "latin.txt", Buffer.from("caf\xe9 1\n", "latin1"));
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
  write(dir, "latin.txt", Buffer.from("caf\xe9 2\n", "latin1"));
  const head = commit(dir, "big change");
  return { ...cloneOf(root, dir), base, head };
}

/** A no-checkout clone of `dir` and its git runner. @param {string} root @param {string} dir */
function cloneOf(root, dir) {
  const clone = path.join(root, "clone");
  git(root, "clone", "--quiet", "--no-checkout", dir, clone);
  /** @type {import("./security-review.parts.js").CloneGit} */
  const inClone = (args) => git(clone, ...args);
  return { dir, clone, inClone };
}

/** A repo whose file `name` is `before` in the base commit and `after` in the change, and its clone.
 * @param {string} name @param {string} before @param {string} after @param {string} [attrs] a
 * .gitattributes the change adds */
function change(name, before, after, attrs) {
  const root = testTempDir("secrev-parts-");
  const dir = path.join(root, "work");
  git(root, "init", "--quiet", "-b", "main", dir);
  git(dir, "config", "user.name", "alpha");
  git(dir, "config", "user.email", "alpha@example.invalid");
  write(dir, name, before);
  const base = commit(dir, "base");
  write(dir, name, after);
  if (attrs) write(dir, ".gitattributes", attrs);
  const head = commit(dir, "change");
  return { ...cloneOf(root, dir), base, head };
}

/** Every part of a plan, as finished. @param {import("./security-review.parts.js").Plan} plan */
const all = (plan) => plan.parts.map((_, i) => i);

test("a big change is cut in parts of at most 20000 characters; each pair of temp commits shows only its part; together they are the change", () => {
  const { clone, base, head, inClone } = bigChange();
  const plan = buildParts(inClone, clone, base, head);
  const { parts } = plan;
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
  // The finished parts rebuild the commit, a Latin-1 file included (applied as git's bytes).
  assert.equal(uncovered(inClone, plan, all(plan)), "");
  // The binary file, both sides of the rename, the deletion and the big new file are each in a part.
  const heads = new Set(parts.flatMap((p) => parseDiff(p.text).map((f) => f.head)));
  for (const f of [
    "img.bin",
    "old/name.js",
    "new/name.js",
    "gone.js",
    "src/new.js",
    "tail.js",
    "latin.txt",
  ])
    // prettier-ignore
    assert.ok(heads.has(`diff --git a/${f} b/${f}`), f);
  // The big new file (one hunk of 900 lines) is itself cut by lines.
  assert.ok(parts.filter((p) => p.text.includes("diff --git a/src/new.js")).length >= 2);
});

test("a part not run, a part's text with a changed line or a file lost, or a text file a part shows only as not text, is named; nothing passes", () => {
  const { clone, base, head, inClone } = bigChange();
  const plan = buildParts(inClone, clone, base, head);
  const n = plan.parts.length;
  // A part not run.
  for (let i = 0; i < n; i++)
    assert.equal(uncovered(inClone, plan, all(plan).filter((j) => j !== i)), `part ${i + 1} of ${n} did not finish`); // prettier-ignore
  /** The plan with part `i`'s text changed by `edit`. @param {number} i @param {(t: string) => string} edit */
  const forged = (i, edit) => ({ ...plan, parts: plan.parts.map((p, j) => (j === i ? { ...p, text: edit(p.text) } : p)) }); // prettier-ignore
  // One changed line lost from a part.
  const withNew = plan.parts.findIndex((p) => p.text.includes("made-up padding line 450"));
  const lost = forged(withNew, (x) => x.replace(/^\+.*made-up padding line 450";\n/m, ""));
  assert.equal(uncovered(inClone, lost, all(plan)), `part ${withNew + 1} of ${n} is not the diff of its temp commits`); // prettier-ignore
  // A whole file lost (the binary one: it has no changed lines, only its file).
  const withBin = plan.parts.findIndex((p) => p.text.includes("diff --git a/img.bin"));
  const noBin = forged(withBin, (x) => x.replace(/diff --git a\/img\.bin[^]*?differ\n/, ""));
  assert.equal(uncovered(inClone, noBin, all(plan)), `part ${withBin + 1} of ${n} is not the diff of its temp commits`); // prettier-ignore
  // The whole diff has img.bin as text (forged): a part's "differ" line never stands in for it.
  const i = parseDiff(plan.full).findIndex((f) => f.head === "diff --git a/img.bin b/img.bin");
  const asText = { ...plan, full: plan.full.replace(/diff --git a\/img\.bin[^]*?differ\n/, ""), names: plan.names.filter((_, j) => j !== i) }; // prettier-ignore
  assert.equal(uncovered(inClone, asText, all(plan)), `part ${withBin + 1} of ${n} shows a/img.bin b/img.bin only as not text, and it is text`); // prettier-ignore
});

/** One made-up line of 2998 characters and its "\n", named `id`. @param {string} id */
const wide = (id) => `${id}${"=".repeat(2998 - id.length)}\n`;
/** Short lines with a blank line after each (many blank lines in the file). @param {string} id */
const airy = (id) => Array.from({ length: 30 }, (_, i) => `${id}${i}\n\n`).join("");

/** #297: a blank line removed in one place and one added near it, in one file cut over several
 * parts. The whole diff shows both (git leaves a line found many times out of its matching when
 * changed lines are around it); the part that holds both pairs them as unchanged. */
function repeatedLine() {
  const [top, end] = [`${airy("p")}pz\n`, `sz\n${airy("s")}`];
  const old = [1, 2, 3, 4, 5].map((k) => wide(`a${k}`)).join("") + `\n${wide("a6")}${wide("a7")}`;
  const now = `${wide("b1")}\n${[2, 3, 4, 5, 6, 7, 8, 9].map((k) => wide(`b${k}`)).join("")}`;
  return change("data/notes.txt", top + old + end, top + now + end);
}

/** The changed lines `sign` + `text` of a diff. @param {string} diff @param {string} sign @param {string} text */
const count = (diff, sign, text) => parseDiff(diff).flatMap((f) => f.hunks.flatMap((h) => h.ops)).filter((o) => o.sign === sign && o.text === text).length; // prettier-ignore

test("#297: a removed and an added line of the same text, paired as unchanged by the part that holds both: the finished parts rebuild the change and it passes", () => {
  const { clone, base, head, inClone } = repeatedLine();
  const plan = buildParts(inClone, clone, base, head);
  assert.ok(plan.parts.length >= 3, `${plan.parts.length} parts`);
  // The case of Triage: the whole diff removes and adds the blank line; the parts together show fewer.
  assert.equal(count(plan.full, "-", "\n"), 1);
  assert.equal(count(plan.full, "+", "\n"), 1);
  const shown = plan.parts.map((p) => p.text).join("");
  assert.ok(count(shown, "-", "\n") + count(shown, "+", "\n") < 2, "a part shows the blank line as unchanged"); // prettier-ignore
  assert.equal(uncovered(inClone, plan, all(plan)), "");
});

test("#297: a part left out, or a part whose temp commits leave out one changed line, stops: the finished parts do not rebuild the change", () => {
  const { clone, base, head, inClone } = repeatedLine();
  const plan = buildParts(inClone, clone, base, head);
  const n = plan.parts.length;
  const differs = "the finished parts do not rebuild the change: data/notes.txt differs";
  // The last part left out of the chain (every other part applies, the tree is not the commit's).
  assert.equal(uncovered(inClone, { ...plan, chain: plan.chain.slice(0, -1) }, all(plan)), differs); // prettier-ignore
  // The last part made again without one of its added lines: a valid diff, shown in full.
  const last = /** @type {import("./security-review.parts.js").Part} */ (plan.parts.at(-1));
  git(clone, "checkout", "--quiet", "--detach", "-f", last.after);
  const file = path.join(clone, "data", "notes.txt");
  writeFileSync(file, readFileSync(file, "utf8").replace(wide("b9"), ""));
  git(clone, "-c", "user.name=alpha", "-c", "user.email=alpha@example.invalid", "commit", "--quiet", "-am", "a line out"); // prettier-ignore
  const after = git(clone, "rev-parse", "HEAD").trim();
  const text = git(clone, plan.attr, ...DIFF, `--unified=${last.context}`, last.before, after);
  assert.match(text, /^\+b8=/m);
  const lineOut = { ...plan, parts: [...plan.parts.slice(0, -1), { ...last, after, text }], chain: [...plan.chain.slice(0, -1), { before: last.before, after, part: n - 1 }] }; // prettier-ignore
  assert.equal(uncovered(inClone, lineOut, all(plan)), differs);
});

test("#297: a .gitattributes of the change marking a file not text, and a global apply.whitespace=error: the file's lines are shown in the parts, and they rebuild the change", (t) => {
  const note = /** @param {string} v */ (v) => Array.from({ length: 450 }, (_, i) => `note ${i} made-up padding text ${v} \n`).join(""); // prettier-ignore
  const { clone, base, head, inClone } = change("data/notes.txt", note("one"), note("two"), "data/notes.txt binary\n"); // prettier-ignore
  const global = path.join(path.dirname(clone), "global.gitconfig");
  writeFileSync(global, "[apply]\n\twhitespace = error\n");
  const was = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = global;
  t.after(() => {
    process.env.GIT_CONFIG_GLOBAL = was;
  });
  const plan = buildParts(inClone, clone, base, head);
  assert.ok(plan.parts.length >= 2, `${plan.parts.length} parts`);
  assert.ok(plan.parts.every((p) => !/^Binary files .* differ$/m.test(p.text)), "no part shows a file as not text"); // prettier-ignore
  assert.ok(plan.parts.some((p) => p.text.includes("+note 300 made-up padding text two \n")));
  assert.equal(uncovered(inClone, plan, all(plan)), "");
});
