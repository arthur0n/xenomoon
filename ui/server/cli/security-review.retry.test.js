// The security review's second run of a failed part, its kept output, and the exact comparison a
// saved result or part is reused for (#276). Throwaway git repos and a fake Claude only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gitIn, readRecord, recordPath } from "./security-review.js";
import { securityReview } from "./security-review.cli.js";
import { hashOf, readPart, savePart } from "./security-review.store.js";
import { BRANCH, bigChange, commit, deps, made, repo, sh, stream, write } from "./security-review.fixture.js"; // prettier-ignore

test("with GIT_DIR (or another repo-routing variable) set, as in a git hook, the temp commits stay in the throwaway clone: the real repo's HEAD, refs and files do not change", async (t) => {
  const { dir } = repoFor(t);
  bigChange(dir);
  const refs = () => [sh(dir, "rev-parse", "HEAD"), sh(dir, "for-each-ref"), sh(dir, "status", "--porcelain")]; // prettier-ignore
  const before = refs();
  process.env.GIT_DIR = path.join(dir, ".git");
  t.after(() => {
    delete process.env.GIT_DIR;
  });
  const { d, calls } = deps(dir, { code: 0, stdout: stream([]) });
  const out = await securityReview(d, BRANCH);
  delete process.env.GIT_DIR;
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.ok(calls.length >= 2);
  assert.deepEqual(refs(), before);
});

test("a reason is written only on a saved review of the branch's current comparison; another target is refused and nothing is written", async (t) => {
  const { dir } = repoFor(t);
  write(dir, "app.js", "export const a = 3;\n");
  const sha = commit(dir, "change");
  let target = "main";
  const { d } = deps(dir, { code: 0, stdout: stream([made("high")]) });
  d.target = () => target;
  assert.equal((await securityReview(d, BRANCH)).code, 1);
  sh(dir, "push", "--quiet", "origin", "main:develop");
  target = "develop";
  const out = await securityReview(d, BRANCH, { finding: "1", reason: "false alarm: made-up" });
  assert.equal(out.code, 1);
  assert.match(out.lines.join("\n"), /was made against another comparison than origin\/develop .*no reason was written/); // prettier-ignore
  const rec = readRecord(recordPath(gitIn(dir), sha), sha);
  assert.ok(rec && rec !== "broken");
  assert.equal(rec.findings[0]?.reason, undefined);
  target = "main";
  assert.equal((await securityReview(d, BRANCH, { finding: "1", reason: "false alarm: made-up" })).code, 0); // prettier-ignore
});

/** @param {import("node:test").TestContext} t */
function repoFor(t) {
  const r = repo();
  t.after(() => {
    rmSync(r.root, { recursive: true, force: true });
  });
  return r;
}

/** The part number a call reviews ("part 2 of 3" → 2). @param {import("./weekly-health.js").ClaudeCall} c */
const partNo = (c) => Number(/BEGIN part (\d+) of/.exec(c.args.join("\n"))?.[1] ?? 0);

test("a part whose run gave no answer runs once more, by code; a finished run never runs again", async (t) => {
  const { dir } = repoFor(t);
  bigChange(dir);
  /** @type {number[]} */ const ran = [];
  const { d } = deps(dir, (c) => {
    ran.push(partNo(c));
    const first = ran.filter((n) => n === 1).length === 1;
    return partNo(c) === 1 && first ? { code: 1, stdout: "", stderr: "made-up overload" } : { code: 0, stdout: stream([]) }; // prettier-ignore
  });
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  const parts = Math.max(...ran);
  assert.ok(parts >= 2);
  assert.deepEqual(ran, [1, 1, ...Array.from({ length: parts - 1 }, (_, i) => i + 2)]);
});

test("two failures of one part: STOP naming the part, the reason and the private file that keeps both runs' output; Claude's error output stays in that file only (#345)", async (t) => {
  const { dir } = repoFor(t);
  const sha = bigChange(dir);
  const { d, calls } = deps(
    dir,
    (c) =>
    partNo(c) === 2 ? { code: 1, stdout: "made-up run output", stderr: "made-up usage limit reached" } : { code: 0, stdout: stream([]) }, // prettier-ignore
  );
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 1);
  const text = out.lines.join("\n");
  const m = /did not finish: part 2 of \d+: claude ended with exit 1, twice; Claude's output and error output are kept in (\S+\.log)\./.exec(text); // prettier-ignore
  assert.doesNotMatch(text, /made-up usage limit reached|made-up run output/);
  assert.ok(m, text);
  const file = m[1] ?? "";
  const priv = path.dirname(recordPath(gitIn(dir), sha));
  assert.equal(path.dirname(file), priv);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const kept = readFileSync(file, "utf8");
  assert.equal(kept.split("made-up run output").length - 1, 2);
  assert.equal(kept.split("made-up usage limit reached").length - 1, 2);
  assert.equal(calls.filter((c) => partNo(c) === 2).length, 2);
  assert.equal(sh(dir, "status", "--porcelain"), "");
});

test("a saved result is returned only for the same target branch, target commit and merge base; another comparison of the same content reuses its saved part (#345)", async (t) => {
  const { dir } = repoFor(t);
  write(dir, "app.js", "export const a = 2;\n");
  const sha = commit(dir, "change");
  let target = "main";
  const { d, calls } = deps(dir, { code: 0, stdout: stream([made("low")]) });
  d.target = () => target;
  assert.equal((await securityReview(d, BRANCH)).code, 0);
  assert.equal((await securityReview(d, BRANCH)).code, 0);
  assert.equal(calls.length, 1, "the same comparison: the saved result");
  // Another target branch at the same commit: a new result, from the saved part of the same content.
  sh(dir, "push", "--quiet", "origin", "main:develop");
  target = "develop";
  assert.equal((await securityReview(d, BRANCH)).code, 0);
  assert.equal(calls.length, 1);
  const first = readRecord(recordPath(gitIn(dir), sha), sha);
  assert.ok(first && first !== "broken");
  assert.equal(first.targetBranch, "develop");
  assert.equal(first.findings.length, 1, "the reused part's finding is kept");
  // The target branch moved on (another target commit, same merge base): reviewed again.
  sh(dir, "checkout", "--quiet", "-b", "dev-next", "main");
  write(dir, "other.js", "export const o = 1;\n");
  commit(dir, "develop moves");
  sh(dir, "push", "--quiet", "origin", "dev-next:develop");
  sh(dir, "checkout", "--quiet", BRANCH);
  assert.equal((await securityReview(d, BRANCH)).code, 0);
  assert.equal(calls.length, 1);
  const file = recordPath(gitIn(dir), sha);
  const rec = readRecord(file, sha);
  assert.ok(rec && rec !== "broken");
  assert.equal(rec.targetBranch, "develop");
  assert.equal(rec.target, sh(dir, "rev-parse", "refs/remotes/origin/develop"));
  assert.equal(rec.base, sh(dir, "merge-base", "refs/remotes/origin/develop", sha));
  // Another merge base in the saved file: not returned; made again (from the saved part).
  writeFileSync(file, JSON.stringify({ ...rec, base: "f".repeat(40) }));
  assert.equal((await securityReview(d, BRANCH)).code, 0);
  const again = readRecord(file, sha);
  assert.ok(again && again !== "broken");
  assert.equal(again.base, rec.base);
  assert.equal(calls.length, 1);
});

test("finished parts are saved; after a stop the next call runs only the parts not finished; the saved parts stay (no end date) and count by content for any comparison (#345)", async (t) => {
  const { dir } = repoFor(t);
  const sha = bigChange(dir, 1500);
  const failAt3 = deps(dir, (c) => (partNo(c) === 3 ? { code: 1, stdout: "" } : { code: 0, stdout: stream([made("medium")]) })); // prettier-ignore
  assert.equal((await securityReview(failAt3.d, BRANCH)).code, 1);
  const priv = path.dirname(recordPath(gitIn(dir), sha));
  /** The saved parts' files (not the groups). */
  const savedParts = () => readdirSync(path.join(priv, "parts")).filter((f) => !f.startsWith("groups-")); // prettier-ignore
  assert.equal(savedParts().length, 2);
  const again = deps(dir, { code: 0, stdout: stream([made("medium")]) });
  const out = await securityReview(again.d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.ok(
    again.calls.every((c) => partNo(c) >= 3),
    "parts 1 and 2 were not run again",
  );
  const rec = readRecord(recordPath(gitIn(dir), sha), sha);
  assert.ok(rec && rec !== "broken");
  assert.equal(rec.findings.length, rec.parts, "the saved parts' findings are kept");
  // Parts of equal content share one key, so there may be fewer files than parts.
  assert.ok(savedParts().length > 2, "the saved parts stay once the review finished");
  // A saved part counts by its content alone, for any commit, target, target commit or merge base.
  const c = { commit: sha, target: "main", targetCommit: "a".repeat(40), base: "b".repeat(40), gitDir: path.dirname(priv) }; // prettier-ignore
  const answer = { findings: [], usage: {}, claude: "9.9.9" };
  savePart(c, hashOf("part text"), answer);
  assert.deepEqual(readPart(c, hashOf("part text")), answer);
  for (const other of [
    { commit: "c".repeat(40) },
    { target: "develop" },
    { targetCommit: "d".repeat(40) },
    { base: "e".repeat(40) },
  ])
    // prettier-ignore
    assert.deepEqual(readPart({ ...c, ...other }, hashOf("part text")), answer, JSON.stringify(other));
  const file = path.join(priv, "parts", `${hashOf("part text")}.json`);
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace(hashOf("part text"), hashOf("other text")),
  );
  assert.equal(readPart(c, hashOf("part text")), null, "a file whose content hash is another's");
});
