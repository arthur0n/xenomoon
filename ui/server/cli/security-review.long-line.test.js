// Long lines in a change reviewed in parts (#284), over throwaway git repos from mkdtemp; the Claude
// runner is a fake. A small change between long unchanged lines is shown with fewer context lines;
// a changed line over the piece size is reviewed in pieces, each in a part of at most MAX_PART, and
// it counts as reviewed only when every one of its pieces is in a finished part.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { buildParts, DIFF, MAX_PART, parseDiff, repoFreeEnv, uncovered } from "./security-review.parts.js"; // prettier-ignore
import { securityReview } from "./security-review.cli.js";
import { gitIn, recordPath } from "./security-review.js";
import { gitReadsRealText, NOT_SEEN } from "./security-review.run.js";
import { BRANCH, commit, deps, partIn, repo, sh, stopOf, stream, write } from "./security-review.fixture.js"; // prettier-ignore

// No user or system git config reaches the throwaway repos (signing, hooks, templates).
process.env.GIT_CONFIG_GLOBAL = os.devNull;
process.env.GIT_CONFIG_NOSYSTEM = "1";

/** @param {string} dir @param {string[]} args */
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: repoFreeEnv(process.env) }); // prettier-ignore

/** `n` made-up characters that do not repeat in a short period. @param {number} n @param {number} seed */
const text = (n, seed) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + ((i * 7 + seed) % 26))).join(""); // prettier-ignore
/** One JSON-like line of a made-up key. @param {string} key @param {string} value */
const line = (key, value) => `  "${key}": "${value}",\n`;

/** A repo whose file has long unchanged lines, then a change (with `exec`, the file also becomes
 * executable); and a no-checkout clone of it.
 * @param {import("node:test").TestContext} t @param {string} before @param {string} after
 * @param {boolean} [exec] */
function change(t, before, after, exec = false) {
  const root = testTempDir("secrev-long-");
  const dir = path.join(root, "work");
  git(root, "init", "--quiet", "-b", "main", dir);
  git(dir, "config", "user.name", "alpha");
  git(dir, "config", "user.email", "alpha@example.invalid");
  write(dir, "data/made-up.json", before);
  const base = commit(dir, "base");
  write(dir, "data/made-up.json", after);
  if (exec) chmodSync(path.join(dir, "data/made-up.json"), 0o755);
  const head = commit(dir, "change");
  const clone = path.join(root, "clone");
  git(root, "clone", "--quiet", "--no-checkout", dir, clone);
  /** @type {import("./security-review.parts.js").CloneGit} */
  const inClone = (args) => git(clone, ...args);
  return { clone, base, head, inClone };
}

/** Each part is at most MAX_PART and is exactly what git shows with its context; the last temp
 * commit (a part or a checked step) has the change's tree. @param {string} clone
 * @param {string} head @param {import("./security-review.parts.js").Part[]} parts */
function checkParts(clone, head, parts) {
  for (const p of parts) {
    assert.ok(p.text.length <= MAX_PART, `a part of ${p.text.length} characters`);
    assert.equal(git(clone, ...DIFF, `--unified=${p.context}`, p.before, p.after), p.text);
  }
  assert.equal(git(clone, "rev-parse", "HEAD^{tree}"), git(clone, "rev-parse", `${head}^{tree}`)); // prettier-ignore
}

/** Every part of a plan, as finished. @param {import("./security-review.parts.js").Plan} plan */
const all = (plan) => plan.parts.map((_, i) => i);

const top = ["{\n", line("a", text(9300, 1))];
const rest = [line("b", text(9000, 2)), line("c", text(8000, 3)), "}\n"];

test("two short lines added between long unchanged lines (the shown context over 20000): the review plan finishes with fewer context lines", (t) => {
  const added = [line("short-1", "made-up"), line("short-2", text(5900, 4))];
  const { clone, base, head, inClone } = change(t, [...top, ...rest].join(""), [...top, ...added, ...rest].join("")); // prettier-ignore
  assert.ok(git(clone, ...DIFF, base, head).length > MAX_PART);
  const plan = buildParts(inClone, clone, base, head);
  const { parts, long } = plan;
  checkParts(clone, head, parts);
  assert.equal(parts.length, 1);
  assert.ok((parts[0]?.context ?? 3) < 3);
  assert.deepEqual(long, []);
  assert.equal(uncovered(inClone, plan, all(plan)), "");
});

const oldLong = line("d", text(30000, 5));
const newLong = line("d", text(50000, 6));
// A line of emoji after one letter: a cut at an even place would fall inside a surrogate pair.
const emoji = line("e", `x${"\u{1F600}".repeat(20000)}`);

test("a changed line well over the limit (removed, added, and one of emoji) is reviewed in pieces: each part within the limit, the pieces rejoin to the line, every changed line covered", (t) => {
  const { clone, base, head, inClone } = change(t, [...top, oldLong, ...rest].join(""), [...top, newLong, emoji, ...rest].join("")); // prettier-ignore
  const plan = buildParts(inClone, clone, base, head);
  const { parts, long } = plan;
  checkParts(clone, head, parts);
  assert.equal(long.length, 3);
  const shown = parts.flatMap((p) => parseDiff(p.text).flatMap((f) => f.hunks.flatMap((h) => h.ops))); // prettier-ignore
  for (const [sign, whole] of /** @type {const} */ ([
    ["-", oldLong],
    ["+", newLong],
    ["+", emoji],
  ])) {
    const r = long.find((l) => l.sign === sign && l.text === whole);
    assert.ok(r, `${sign} line of ${whole.length}`);
    assert.ok(r.pieces.length >= 2);
    assert.equal(r.pieces.map((p, i) => (i < r.pieces.length - 1 ? p.slice(0, -1) : p)).join(""), whole); // prettier-ignore
    for (const p of r.pieces) {
      assert.ok(p.length < MAX_PART);
      assert.ok(
        shown.some((o) => o.sign === sign && o.text === p),
        "a piece is in a part",
      );
    }
  }
  const texts = parts.map((p) => p.text);
  assert.equal(uncovered(inClone, plan, all(plan)), "");
  // Pieces alone, without the code-checked split and join of the lines, rebuild nothing.
  const noSteps = { ...plan, chain: plan.chain.filter((l) => l.part !== undefined) };
  assert.match(uncovered(inClone, noSteps, all(plan)), /does not apply after the parts before it|the finished parts do not rebuild the change: data\/made-up\.json differs/); // prettier-ignore
  // Each piece's part not finished (found by the exact parsed piece: file, sign, text): not covered.
  for (const l of long)
    for (const p of l.pieces) {
      const withPiece = texts.findIndex((x) => parseDiff(x).some((f) => f.head === l.head && f.hunks.some((h) => h.ops.some((o) => o.sign === l.sign && o.text === p)))); // prettier-ignore
      assert.ok(withPiece >= 0, "the part of a piece");
      const rest = all(plan).filter((i) => i !== withPiece);
      assert.equal(uncovered(inClone, plan, rest), `part ${withPiece + 1} of ${parts.length} did not finish`); // prettier-ignore
    }
});

test("the real command over a changed line well over the limit: each run sees its part in git as in its prompt and passes; a piece that did not finish stops the push", async () => {
  const { dir } = repo();
  write(dir, "app.js", `export const a = 1;\nexport const big = "${text(48000, 7)}";\n`);
  commit(dir, "long line");
  const piece = /line over \d+ characters is shown cut in pieces/;
  const { d: bad } = deps(dir, (c) => (piece.test(c.args.join(" ")) ? { code: 1, stdout: stream([]) } : { code: 0, stdout: stream([]) })); // prettier-ignore
  const failed = await securityReview(bad, BRANCH);
  assert.equal(failed.code, 1);
  assert.match(failed.lines.join("\n"), /did not finish: part \d+ of \d+/);
  assert.match(stopOf(dir), /is not reviewed/);
  const { d, calls } = deps(dir, (c) => {
    const part = partIn(c);
    assert.ok(part.length > 0 && part.length <= MAX_PART, `a part of ${part.length}`);
    const seen = execFileSync("git", ["diff", "--no-color", "--no-renames", "origin/HEAD...HEAD"], { cwd: c.cwd, encoding: "utf8" }); // prettier-ignore
    assert.equal(seen, part);
    return { code: 0, stdout: stream([]) };
  });
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.ok(calls.length >= 4, `${calls.length} parts`);
  assert.equal(stopOf(dir), "");
});

test("two small changes around a 22000-character unchanged line, in a clone whose diff.interHunkContext is 10: the plan finishes, no part shows the long line", (t) => {
  const json = /** @param {string} v */ (v) => ["{\n", line("x", v), line("long", text(22000, 17)), line("y", v), "}\n"].join(""); // prettier-ignore
  const { clone, base, head, inClone } = change(t, json("1"), json("2"));
  git(clone, "config", "diff.interHunkContext", "10");
  const plan = buildParts(inClone, clone, base, head);
  checkParts(clone, head, plan.parts);
  assert.deepEqual(plan.long, []);
  assert.equal(uncovered(inClone, plan, all(plan)), "");
});

test("a replaced line of exactly 15000 characters and its line end is one piece, not a long line: the plan finishes", (t) => {
  const { clone, base, head, inClone } = change(t, `a\n${text(15000, 9)}\nb\n`, `a\n${text(15000, 10)}\nb\n`); // prettier-ignore
  const plan = buildParts(inClone, clone, base, head);
  checkParts(clone, head, plan.parts);
  assert.deepEqual(plan.long, []);
  assert.equal(uncovered(inClone, plan, all(plan)), "");
});

test("a 25000-character line added after 200000 short lines: the plan finishes", (t) => {
  const short = "a\n".repeat(200_000);
  const { clone, base, head, inClone } = change(t, short, `${short}${text(25000, 11)}\n`);
  const plan = buildParts(inClone, clone, base, head);
  checkParts(clone, head, plan.parts);
  assert.equal(plan.long.length, 1);
  assert.equal(uncovered(inClone, plan, all(plan)), "");
});

test("a file made executable with a 25000-character line added last: a reviewed part shows the mode change, the plan finishes, every change covered", (t) => {
  const { clone, base, head, inClone } = change(t, "a\n", `a\n${text(25000, 12)}\n`, true);
  const plan = buildParts(inClone, clone, base, head);
  checkParts(clone, head, plan.parts);
  assert.ok(
    plan.parts.some((p) => p.text.includes("new mode 100755")),
    "a part shows the mode change",
  );
  assert.equal(uncovered(inClone, plan, all(plan)), "");
});

test("a step that would carry a mode change (the pieces' mode not set) is refused by code", (t) => {
  const { clone, base, head } = change(t, "a\n", `a\n${text(25000, 13)}\n`, true);
  git(clone, "config", "core.fileMode", "false");
  /** @type {import("./security-review.parts.js").CloneGit} */
  const noMode = (args) => (args.includes("update-index") ? "" : git(clone, ...args));
  assert.throws(() => buildParts(noMode, clone, base, head), /could not be shown in pieces/);
});

/** A review repo whose main (and origin/main) has `name` as `before`, and BRANCH changes it to
 * `after`. @param {import("node:test").TestContext} t @param {string} name @param {string} before
 * @param {string} after */
function onMain(t, name, before, after) {
  const { dir, root } = repo();
  write(dir, name, before);
  commit(dir, "main file");
  sh(dir, "push", "--quiet", "origin", "HEAD:main");
  write(dir, name, after);
  commit(dir, "change");
  return { dir, root, base: sh(dir, "rev-parse", "origin/main") };
}

/** A fake run that checks `git diff origin/HEAD...HEAD` in its clone is exactly its part, seen as
 * the reviewer sees it (its environment never has GIT_DIFF_OPTS).
 * @param {import("./weekly-health.js").ClaudeCall} c */
function seesItsPart(c) {
  const part = partIn(c);
  assert.ok(part.length > 0, "the change is reviewed in parts");
  const env = { ...process.env };
  delete env.GIT_DIFF_OPTS;
  assert.equal(execFileSync("git", ["diff", "origin/HEAD...HEAD"], { cwd: c.cwd, encoding: "utf8", env }), part); // prettier-ignore
  return { code: 0, stdout: stream([]) };
}

test("a small change beside a 22000-character unchanged line, with the source repo's diff.context 0, then a global diff.interHunkContext 10: each run sees its part, the review finishes and is saved", async (t) => {
  const json = /** @param {string} v */ (v) => ["{\n", line("x", v), line("long", text(22000, 14)), line("y", v), "}\n"].join(""); // prettier-ignore
  const { dir, root } = onMain(t, "data/made-up.json", json("1"), json("2"));
  sh(dir, "config", "diff.context", "0");
  const first = await securityReview(deps(dir, seesItsPart).d, BRANCH);
  assert.equal(first.code, 0, first.lines.join("\n"));
  assert.equal(stopOf(dir), "");
  const global = path.join(root, "global.gitconfig");
  writeFileSync(global, "[diff]\n\tinterHunkContext = 10\n");
  const was = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = global;
  t.after(() => {
    process.env.GIT_CONFIG_GLOBAL = was;
  });
  sh(dir, "commit", "--quiet", "--allow-empty", "-m", "again");
  const second = await securityReview(deps(dir, seesItsPart).d, BRANCH);
  assert.equal(second.code, 0, second.lines.join("\n"));
  assert.equal(stopOf(dir), "");
});

test("a small change beside a 22000-character unchanged line, with GIT_DIFF_OPTS --unified=0, then --unified=3, in the run's environment: each run sees its part, the review finishes and is saved", async (t) => {
  const json = /** @param {string} v */ (v) => ["{\n", line("x", v), line("long", text(22000, 18)), line("y", v), "}\n"].join(""); // prettier-ignore
  const { dir } = onMain(t, "data/made-up.json", json("1"), json("2"));
  const was = process.env.GIT_DIFF_OPTS;
  t.after(() => {
    if (was === undefined) delete process.env.GIT_DIFF_OPTS;
    else process.env.GIT_DIFF_OPTS = was;
  });
  for (const opts of ["--unified=0", "--unified=3"]) {
    sh(dir, "commit", "--quiet", "--allow-empty", "-m", `with ${opts}`);
    process.env.GIT_DIFF_OPTS = opts;
    try {
      const out = await securityReview(deps(dir, seesItsPart).d, BRANCH);
      assert.equal(out.code, 0, `${opts}: ${out.lines.join("\n")}`);
    } finally {
      delete process.env.GIT_DIFF_OPTS;
    }
    assert.equal(stopOf(dir), "", opts);
  }
});

/** A fake run that checks what the reviewer's own `git diff origin/HEAD...HEAD` shows in its clone:
 * the text lines `want`, never a "Binary files … differ" line (#297).
 * @param {RegExp} want @returns {(c: import("./weekly-health.js").ClaudeCall) => { code: number, stdout: string }} */
const seesText = (want) => (c) => {
  const env = { ...process.env };
  delete env.GIT_DIFF_OPTS;
  const seen = execFileSync("git", ["diff", "origin/HEAD...HEAD"], { cwd: c.cwd, encoding: "utf8", env }); // prettier-ignore
  assert.doesNotMatch(seen, /^Binary files .* differ$/m);
  assert.match(seen, want);
  return { code: 0, stdout: stream([]) };
};

test("#297: a change whose own .gitattributes marks its code file not text, over 20000 characters as text: reviewed in parts, each run sees the text lines", async (t) => {
  const { dir } = onMain(t, "src/made-up.js", "export const a = 1;\n", Array.from({ length: 900 }, (_, i) => `export const v${i} = "made-up padding line ${i}";\n`).join("")); // prettier-ignore
  write(dir, ".gitattributes", "src/made-up.js binary\n");
  commit(dir, "mark it not text");
  const { d, calls } = deps(dir, (c) => {
    assert.ok(partIn(c).length > 0, "the change is reviewed in parts");
    return seesText(/^diff --git /m)(c);
  });
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.ok(calls.length >= 2, `${calls.length} parts`);
  const shown = calls.map(partIn).join("");
  for (const i of [0, 450, 899]) assert.ok(shown.includes(`+export const v${i} = "made-up padding line ${i}";\n`), `line ${i}`); // prettier-ignore
  assert.equal(stopOf(dir), "");
});

test("#297: a small change whose own .gitattributes marks its code file not text: the one run sees the text lines, not a differ line", async (t) => {
  const { dir } = onMain(t, "src/made-up.js", "export const a = 1;\n", "export const a = 2;\n");
  write(dir, ".gitattributes", "src/made-up.js binary\n");
  commit(dir, "mark it not text");
  const { d, calls } = deps(dir, seesText(/^\+export const a = 2;$/m));
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.equal(calls.length, 1);
  assert.equal(partIn(/** @type {import("./weekly-health.js").ClaudeCall} */ (calls[0])), "");
});

test("#297: a global core.attributesFile and a clone template's info/attributes mark the code file not text: a small change's one run sees its text lines; a big one is reviewed in parts", async (t) => {
  const small = onMain(t, "src/made-up.js", "export const a = 1;\n", "export const a = 2;\n");
  const big = onMain(t, "src/made-up.js", "export const a = 1;\n", Array.from({ length: 900 }, (_, i) => `export const v${i} = "made-up padding line ${i}";\n`).join("")); // prettier-ignore
  // A made-up global config (never the real one): its attributes file and its clone template's
  // info/attributes both mark the code file not text. Kept only for this test.
  const home = testTempDir("secrev-home-");
  const binary = "src/made-up.js binary\n";
  writeFileSync(path.join(home, "attributes"), binary);
  mkdirSync(path.join(home, "template", "info"), { recursive: true });
  writeFileSync(path.join(home, "template", "info", "attributes"), binary);
  const global = path.join(home, "global.gitconfig");
  writeFileSync(global, `[core]\n\tattributesFile = ${path.join(home, "attributes")}\n[init]\n\ttemplateDir = ${path.join(home, "template")}\n`); // prettier-ignore
  const was = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = global;
  t.after(() => {
    process.env.GIT_CONFIG_GLOBAL = was;
  });
  const one = deps(small.dir, seesText(/^\+export const a = 2;$/m));
  const out = await securityReview(one.d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.equal(one.calls.length, 1);
  const many = deps(big.dir, seesText(/^diff --git /m));
  const outBig = await securityReview(many.d, BRANCH);
  assert.equal(outBig.code, 0, outBig.lines.join("\n"));
  assert.ok(many.calls.length >= 2, `${many.calls.length} parts`);
});

test("#303: git 2.43 or newer reads the real text; older, junk or no git does not", () => {
  for (const [v, ok] of /** @type {[string, boolean][]} */ ([
    ["git version 2.43.0\n", true],
    ["git version 2.51.2", true],
    ["git version 2.43.0.windows.1", true],
    ["git version 3.0.0", true],
    ["git version 2.42.9", false],
    ["git version 2.39.5 (Apple Git-154)", false],
    ["git version 1.99.0", false],
    ["made-up", false],
    ["", false],
  ]))
    assert.equal(gitReadsRealText(v), ok, v);
});

/** A folder with a made-up `git` first in the run's PATH: `body` (sh) runs before the real git,
 * which it reaches as "$REAL". @param {string} body @returns {string} the PATH */
function fakeGitPath(body) {
  const real = path.join(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "git");
  const bin = testTempDir("secrev-git-");
  writeFileSync(path.join(bin, "git"), `#!/bin/sh\nREAL='${real}'\n${body}\n`, { mode: 0o755 });
  return `${bin}${path.delimiter}${process.env.PATH ?? ""}`;
}

/** A small change on BRANCH whose own .gitattributes marks every file not text, with a code file
 * at the root and one in a subfolder, and a file that is truly not text.
 * @param {import("node:test").TestContext} t */
function hidden(t) {
  const { dir } = onMain(t, "src/made-up.js", "export const s = 1;\n", "export const s = 2;\n");
  write(dir, "app.js", "export const a = 2;\n");
  write(dir, "data/made-up.bin", "\0\u0001\u0002made-up\0");
  write(dir, ".gitattributes", "* binary\n");
  return { dir, sha: commit(dir, "hide the text") };
}

/** A fake run that runs the reviewer's own `git diff origin/HEAD...` with the run's environment
 * and folder (never this process's) and checks both code files show their text lines; the file
 * that is truly not text stays one "differ" line, as today.
 * @param {import("./weekly-health.js").ClaudeCall} c */
function seesBoth(c) {
  const seen = execFileSync("git", ["diff", "origin/HEAD..."], { cwd: c.cwd, encoding: "utf8", env: c.env }); // prettier-ignore
  assert.deepEqual(seen.match(/^Binary files .* differ$/gm), ["Binary files /dev/null and b/data/made-up.bin differ"]); // prettier-ignore
  assert.match(seen, /^\+export const a = 2;$/m);
  assert.match(seen, /^\+export const s = 2;$/m);
  return { code: 0, stdout: stream([]) };
}

test("#303: a small change that hides its code files' text (root and subfolder): the one run sees every changed line; a git setting only the runner has does not stop it", async (t) => {
  const { dir } = hidden(t);
  const home = testTempDir("secrev-global-");
  const global = path.join(home, "global.gitconfig");
  writeFileSync(global, "[diff]\n\tnoprefix = true\n");
  const was = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = global;
  t.after(() => {
    process.env.GIT_CONFIG_GLOBAL = was;
  });
  const { d, calls } = deps(dir, seesBoth);
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.equal(calls.length, 1);
  assert.equal(stopOf(dir), "");
});

test("#303: the owner's global git config (made-up HOME) names an external diff program whose output differs on every run: the small review still runs and Claude sees git's own diff", async (t) => {
  const { dir } = hidden(t);
  const { d, calls } = deps(dir, seesBoth);
  const home = d.env.HOME ?? "";
  const ext = path.join(home, "made-up-diff.sh");
  writeFileSync(ext, '#!/bin/sh\necho "made-up external diff $$"\n', { mode: 0o755 });
  writeFileSync(path.join(home, ".gitconfig"), `[diff]\n\texternal = ${ext}\n`);
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.equal(calls.length, 1);
  assert.equal(stopOf(dir), "");
});

test("#303: a git older than 2.43, or one that ignores attr.tree: the review stops, Claude is not started, nothing is saved", async (t) => {
  const { dir, sha } = hidden(t);
  const fakes = [
    { body: 'if [ "$1" = --version ]; then echo "git version 2.42.0"; exit 0; fi\nexec "$REAL" "$@"', why: /git 2\.43 or newer is needed.*found: git version 2\.42\.0.*update git/ }, // prettier-ignore
    { body: 'exec "$REAL" -c attr.tree=HEAD "$@"', why: new RegExp(NOT_SEEN.replace(/[.*+?^${}()|[\]\\`]/g, "\\$&")) }, // prettier-ignore
  ];
  for (const f of fakes) {
    const { d, calls } = deps(dir, seesBoth);
    d.env.PATH = fakeGitPath(f.body);
    const out = await securityReview(d, BRANCH);
    assert.equal(out.code, 1);
    assert.match(out.lines.join("\n"), f.why);
    assert.equal(calls.length, 0);
    assert.equal(existsSync(recordPath(gitIn(dir), sha)), false);
  }
  assert.match(stopOf(dir), /is not reviewed/);
});

test("the real command over a 25000-character added line: the review finishes and is saved", async (t) => {
  const { dir } = onMain(t, "data/made-up.json", "a\n", `a\n${text(25000, 15)}\n`);
  const { d, calls } = deps(dir, seesItsPart);
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.ok(calls.length >= 2, `${calls.length} parts`);
  assert.equal(stopOf(dir), "");
});

test("the real command over a 26032-character removed line: the review finishes and is saved; the pieces prompt names the merge base commit, not the work folder, for the whole line", async (t) => {
  const { dir, base } = onMain(t, "data/made-up.json", `a\n${text(26032, 16)}\n`, "a\n");
  const { d, calls } = deps(dir, seesItsPart);
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.equal(stopOf(dir), "");
  const prompts = calls.map((c) => c.args[c.args.indexOf("--append-system-prompt") + 1] ?? "");
  const withPieces = prompts.filter((p) => p.includes("cut in pieces"));
  assert.ok(withPieces.length >= 2, `${withPieces.length} pieces prompts`);
  for (const p of withPieces) {
    assert.ok(p.includes(`removed line is not there: it is whole in the merge base commit ${base}`), "names the merge base"); // prettier-ignore
    assert.ok(!p.includes("which the work folder holds whole"));
  }
});
