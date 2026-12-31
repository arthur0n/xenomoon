// The security review of a change (#255) over throwaway git repos from mkdtemp: the Claude runner
// is a fake (no test starts `claude` or reaches the network), every finding is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { exemptFile, gitIn, prePushChecks, readRecord, recordPath, REVIEW_RULES, reviewCheck, reviewStop } from "./security-review.js"; // prettier-ignore
import { readPart, savePart } from "./security-review.store.js";
import { lastLineRead, PROMPT, readReview, reviewArgs, reviewEnv } from "./security-review.run.js"; // prettier-ignore
import { securityReview } from "./security-review.cli.js";
import { BRANCH, commit, deps, made, partIn, RANGE, readSaved, repo, sh, stopOf, stream, write } from "./security-review.fixture.js"; // prettier-ignore

test("a code commit: not reviewed is refused naming the command; reviewed clean passes; the file is 0600 in a 0700 folder under the git dir", async () => {
  const { dir } = repo();
  write(dir, "app.js", "export const a = 2;\n");
  const sha = commit(dir, "change");
  assert.match(stopOf(dir), /is not reviewed\. Run `issuekit security-review fix\/1-alpha`/);
  const { d, calls } = deps(dir, { code: 0, stdout: stream([]) });
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.equal(calls.length, 1);
  // A small change runs as before: one run, the plain prompt, no part, no parts in the output.
  assert.deepEqual(calls[0]?.args, reviewArgs());
  assert.doesNotMatch(out.lines.join("\n"), /parts/);
  assert.equal(stopOf(dir), "");
  const file = recordPath(gitIn(dir), sha);
  assert.equal(file, path.join(sh(dir, "rev-parse", "--path-format=absolute", "--git-common-dir"), "xenomoon-security", `${sha}.json`)); // prettier-ignore
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(path.dirname(file)).mode & 0o777, 0o700);
  assert.equal(sh(dir, "status", "--porcelain"), "");
  const rec = readRecord(file, sha);
  assert.ok(rec && rec !== "broken");
  assert.equal(rec.claude, "9.9.9");
  assert.equal(rec.target, sh(dir, "rev-parse", "refs/remotes/origin/main"));
  // The clone was detached at the commit, with origin/HEAD at the target; then deleted.
  const cwd = calls[0]?.cwd ?? "";
  assert.equal(existsSync(cwd), false);
  // A second run reads the file and starts no Claude.
  assert.equal((await securityReview(d, BRANCH)).code, 0);
  assert.equal(calls.length, 1);
});

test("an open high refuses with ids and the file, never the title; a reason lets it pass; medium and low pass and are shown", async () => {
  const { dir } = repo();
  write(dir, "app.js", "export const a = 3;\n");
  commit(dir, "change");
  const { d } = deps(dir, { code: 0, stdout: stream([made("medium"), made("high"), made("low")]) });
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 1);
  assert.doesNotMatch(out.lines.join("\n"), /made-up|app\.js/);
  assert.match(out.lines.join("\n"), /1 high, 1 medium, 1 low, worst high/);
  assert.match(stopOf(dir), /has 1 open high finding\(s\) \(ids 2, in .*xenomoon-security/);
  assert.equal((await securityReview(d, BRANCH, { finding: "9", reason: "x" })).code, 1);
  assert.equal((await securityReview(d, BRANCH, { finding: "2", reason: "  " })).code, 1);
  const ok = await securityReview(d, BRANCH, { finding: "2", reason: "false alarm: the input is a constant" }); // prettier-ignore
  assert.equal(ok.code, 0);
  const c = reviewCheck(gitIn(dir), RANGE, `refs/heads/${BRANCH}`);
  assert.equal(c.stop, "");
  assert.match(c.note, /1 high, 1 medium, 1 low \(no stop\)/);
});

test("a changed commit (amend, rebase) has a new id: refused again, the old reason does not count", async () => {
  const { dir } = repo();
  write(dir, "app.js", "export const a = 4;\n");
  commit(dir, "change");
  const { d } = deps(dir, { code: 0, stdout: stream([made("high")]) });
  await securityReview(d, BRANCH);
  await securityReview(d, BRANCH, { finding: "1", reason: "owner said yes" });
  assert.equal(stopOf(dir), "");
  sh(dir, "commit", "--quiet", "--amend", "-m", "change, reworded");
  assert.match(stopOf(dir), /is not reviewed/);
});

test("Claude did not finish a part (exit, time limit, a part read from its saved file only halfway): exit 1, nothing saved, push still refused", async () => {
  const { dir } = repo();
  write(dir, "app.js", `${"export const big = 'made-up padding line';\n".repeat(900)}`);
  const sha = commit(dir, "big change");
  /** @type {Parameters<typeof deps>[1][]} */
  const bad = [
    { code: 1, stdout: stream([]) },
    { code: null, stdout: "", error: "stopped after 14 minutes" },
    (c) => readSaved(c, 100),
  ];
  for (const out of bad) {
    const r = await securityReview(deps(dir, out).d, BRANCH);
    assert.equal(r.code, 1);
    assert.match(r.lines.join("\n"), /did not finish: part 1 of \d+: .*run `issuekit security-review fix\/1-alpha` again later\.$/m); // prettier-ignore
    assert.equal(existsSync(recordPath(gitIn(dir), sha)), false);
  }
  assert.match(stopOf(dir), /is not reviewed/);
  // Read to its last line from the saved file, each part is finished.
  const { d, calls } = deps(dir, (c) => readSaved(c));
  assert.equal((await securityReview(d, BRANCH)).code, 0);
  assert.ok(calls.length > 1);
});

test("a big change is reviewed in parts: one run per part, each sees only its part in git and in its prompt; findings of all parts are kept; the output names the parts", async () => {
  const { dir } = repo();
  write(dir, "app.js", `${"export const big = 'made-up padding line';\n".repeat(1500)}`);
  write(dir, "lib/extra.js", `${"export const more = 'made-up padding line';\n".repeat(300)}`);
  const sha = commit(dir, "big change");
  /** @type {string[]} */ const seen = [];
  const { d, calls } = deps(dir, (c) => {
    const part = partIn(c);
    assert.ok(part.length > 0 && part.length <= 20000, `a part of ${part.length}`);
    // What /security-review diffs in the clone at the time of the run is exactly that part.
    const shown = execFileSync("git", ["diff", "--no-color", "--no-renames", "origin/HEAD...HEAD"], { cwd: c.cwd, encoding: "utf8" }); // prettier-ignore
    assert.equal(shown, part);
    assert.match(c.args[c.args.indexOf("--settings") + 1] ?? "", /"bashOutputMaxChars":30000/);
    seen.push(part);
    return { code: 0, stdout: stream([made("medium")]) };
  });
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.ok(calls.length >= 4, `${calls.length} parts`);
  assert.match(out.lines.join("\n"), new RegExp(`reviewed in ${calls.length} parts, ${calls.length} medium`)); // prettier-ignore
  assert.ok(seen.some((p) => p.includes("lib/extra.js")));
  const rec = readRecord(recordPath(gitIn(dir), sha), sha);
  assert.ok(rec && rec !== "broken");
  assert.deepEqual(rec.findings.map((f) => f.id), Array.from({ length: calls.length }, (_, i) => i + 1)); // prettier-ignore
  assert.equal(rec.parts, calls.length);
  assert.equal(stopOf(dir), "");
});

test("a finished review: exit 0, no is_error, structured output, and a big diff saved to a file read to its last line", () => {
  const first = "diff --git a/app.js b/app.js";
  /** Read lines `from`..`to` of `file`, its line 1 being `head`. @param {string} file
   * @param {number} from @param {number} to @param {string} [head] */
  const part = (file, from, to, head = first) => {
    const nums = Array.from({ length: to - from + 1 }, (_, i) => from + i);
    return nums.map((n) => `${String(n).padStart(6)}\t${n === 1 ? head : "line"}`).join("\n");
  };
  /** @param {[string, number, number, string?][]} parts */
  const read = (parts) => [
    { type: "assistant", message: { content: parts.map(([f], i) => ({ type: "tool_use", id: `r${i}`, name: "Read", input: { file_path: f } })) } }, // prettier-ignore
    { type: "user", message: { content: parts.map(([f, a, b, h], i) => ({ type: "tool_result", tool_use_id: `r${i}`, content: part(f, a, b, h) })) } }, // prettier-ignore
  ];
  const saved = "/tmp/saved/out.txt";
  assert.equal(
    lastLineRead(
      read([
        [saved, 1, 450],
        [saved, 451, 900],
      ]),
      "/c/repo",
      first,
    ),
    900,
  );
  // A gap, the clone's own file, and another file outside the clone do not count.
  assert.equal(
    lastLineRead(
      read([
        [saved, 1, 400],
        [saved, 500, 900],
      ]),
      "/c/repo",
      first,
    ),
    400,
  );
  assert.equal(lastLineRead(read([[saved, 1, 400], ["/c/repo/app.js", 1, 5000]]), "/c/repo", first), 400); // prettier-ignore
  assert.equal(lastLineRead(read([[saved, 1, 400], ["/tmp/other.txt", 1, 5000, "other"]]), "/c/repo", first), 400); // prettier-ignore
  /** @param {[string, number, number, string?][]} parts */
  const r = (parts) => ({ code: 0, stdout: [...read(parts).map((l) => JSON.stringify(l)), stream([])].join("\n") }); // prettier-ignore
  const big = { diffLines: 900, big: true, cloneDir: "/c/repo", first };
  assert.equal(readReview(r([[saved, 1, 900]]), big).ok, true);
  assert.equal(
    readReview(
      r([
        [saved, 1, 400],
        [saved, 401, 899],
      ]),
      big,
    ).ok,
    false,
  );
  assert.equal(
    readReview(
      r([
        [saved, 1, 400],
        [saved, 500, 900],
      ]),
      big,
    ).ok,
    false,
  );
  // A small diff: each failed shape alone is no finished review.
  const small = { diffLines: 3, big: false, cloneDir: "/c/repo" };
  assert.equal(readReview({ code: 0, stdout: stream([]) }, small).ok, true);
  assert.equal(readReview({ code: 1, stdout: stream([]) }, small).ok, false);
  assert.equal(readReview({ code: 0, stdout: stream([], { is_error: true }) }, small).ok, false);
  assert.equal(readReview({ code: 0, stdout: stream([], { structured_output: null }) }, small).ok, false); // prettier-ignore
  assert.equal(readReview({ code: 0, stdout: "" }, small).ok, false);
});

test("a part read from a saved file must be shown exactly from line 1 to its last line, wherever the file is and wherever the reads started", () => {
  const partLines = ["diff --git a/app.js b/app.js", "index 1..2 100644", "--- a/app.js", "+++ b/app.js", "@@ -1 +1 @@", "-export const a = 1;", "+export const a = 2;", ""]; // prettier-ignore
  const shape = { diffLines: 7, big: false, partLines, cloneDir: "/c/repo" };
  /** A run whose Reads of `file` showed lines `from`..`to` (texts from `texts`).
   * @param {[string, number, number, string[]][]} reads */
  const run = (reads) => {
    const recs = [
      { type: "assistant", message: { content: reads.map(([f], i) => ({ type: "tool_use", id: `r${i}`, name: "Read", input: { file_path: f } })) } }, // prettier-ignore
      { type: "user", message: { content: reads.map(([, a, b, texts], i) => ({ type: "tool_result", tool_use_id: `r${i}`, content: Array.from({ length: b - a + 1 }, (_, k) => `${String(a + k).padStart(6)}\t${texts[a + k - 1] ?? ""}`).join("\n") })) } }, // prettier-ignore
    ];
    return { code: 0, stdout: [...recs.map((l) => JSON.stringify(l)), stream([])].join("\n") };
  };
  const inClone = "/c/repo/.claude/saved-output.txt";
  // Read from line 2 on, inside the clone: the part came from a file, line 1 was never shown.
  assert.equal(readReview(run([[inClone, 2, 7, partLines]]), shape).ok, false);
  // The same file read from line 1 to the end: proven.
  assert.equal(readReview(run([[inClone, 1, 7, partLines]]), shape).ok, true);
  // A file outside the clone whose lines differ from the part at line 6: not proven.
  const other = partLines.map((l, i) => (i === 5 ? "-something else" : l));
  assert.equal(readReview(run([["/tmp/saved/out.txt", 1, 7, other]]), shape).ok, false);
  // Only a source file of the repo read (no diff line): the part came from the prompt.
  assert.equal(readReview(run([["/c/repo/app.js", 1, 1, ["export const a = 2;"]]]), shape).ok, true); // prettier-ignore
  // Read from line 6 on with no header shown: 3 lines in a row equal to the part's lines: caught.
  assert.equal(readReview(run([[inClone, 6, 8, partLines]]), shape).ok, false);
  // A source file with one incidental equal line (a context ` }` at the same number): not the part.
  const withBrace = [...partLines.slice(0, 4), "@@ -1,2 +1,2 @@", "-export const a = 1;", "+export const a = 2;", " }", ""]; // prettier-ignore
  const source = ["function f() {", "  return 1;", "x", "y", "z", "w", "v", " }"];
  assert.equal(readReview(run([["/c/repo/lib.js", 1, 8, source]]), { ...shape, diffLines: 8, partLines: withBrace }).ok, true); // prettier-ignore
});

test("no review needed: only text, styles, images or tests, and an update from a base repo; .svg and unknown kinds are code", async () => {
  for (const f of [
    "docs/a.md",
    "x.txt",
    "s.css",
    "s.scss",
    "i.png",
    "i.jpg",
    "a.test.js",
    "b.test.jsx",
    "agents/alpha.md",
  ])
    // prettier-ignore
    assert.equal(exemptFile(f), true, f);
  for (const f of ["logo.svg", "a.js", "x.json", "run.sh", "Makefile", ".husky/pre-push"]) assert.equal(exemptFile(f), false, f); // prettier-ignore
  const { dir } = repo();
  write(dir, "README.md", "# alpha\n");
  write(dir, "s.css", "a{}\n");
  write(dir, "i.png", "made-up");
  write(dir, "app.test.js", "// made-up\n");
  commit(dir, "text only");
  assert.equal(stopOf(dir), "");
  const { d, calls } = deps(dir, { code: 0, stdout: stream([]) });
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0);
  assert.match(out.lines.join("\n"), /not needed \(only text, styles, images or tests change\); Claude was not started/); // prettier-ignore
  // An update merge from a base repo (Base-commit mark, base-repo.js) carrying code.
  const base = sh(dir, "rev-parse", "HEAD");
  sh(dir, "checkout", "--quiet", "--orphan", "upstream");
  write(dir, "lib.js", "export const b = 1;\n");
  const up = commit(dir, "base repo code");
  sh(dir, "checkout", "--quiet", BRANCH);
  sh(dir, "merge", "--quiet", "--no-ff", "--allow-unrelated-histories", "--no-commit", up);
  sh(dir, "commit", "--quiet", "-m", `update from base\n\nBase-commit: ${up}`);
  assert.notEqual(sh(dir, "rev-parse", "HEAD"), base);
  assert.equal(stopOf(dir), "");
  assert.equal((await securityReview(d, BRANCH)).code, 0);
  assert.equal(calls.length, 0);
});

test("an empty diff against the target and nothing sent start no Claude", async () => {
  const { dir } = repo();
  const { d, calls } = deps(dir, { code: 0, stdout: stream([]) });
  assert.equal(stopOf(dir), "");
  assert.equal((await securityReview(d, BRANCH)).code, 0);
  write(dir, "app.js", "export const a = 5;\n");
  commit(dir, "change");
  sh(dir, "revert", "--quiet", "--no-edit", "HEAD");
  assert.match(stopOf(dir), /is not reviewed/);
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0);
  assert.match(out.lines.join("\n"), /diff against origin\/main is empty; Claude was not started/);
  assert.equal(calls.length, 0);
  // The command and the gate agree: a finished record with no findings and why no run, so the push passes.
  const sha = sh(dir, "rev-parse", "HEAD");
  const rec = readRecord(recordPath(gitIn(dir), sha), sha);
  assert.ok(rec && rec !== "broken");
  assert.deepEqual(rec.findings, []);
  assert.match(rec.noRun ?? "", /empty; Claude was not started/);
  assert.equal(stopOf(dir), "");
});

/** A base repo update merged into BRANCH (the Base-commit mark of base-repo.js) bringing code.
 * @param {string} dir @param {string} name the base branch @returns {string} the merge */
function updateMerge(dir, name) {
  sh(dir, "checkout", "--quiet", "--orphan", name);
  sh(dir, "rm", "-r", "--quiet", "--cached", ".");
  write(dir, `${name}.js`, "export const b = 1;\n");
  sh(dir, "add", `${name}.js`);
  sh(dir, "commit", "--quiet", "-m", "base repo code");
  const up = sh(dir, "rev-parse", "HEAD");
  sh(dir, "clean", "--quiet", "-fd");
  sh(dir, "checkout", "--quiet", "-f", BRANCH);
  sh(dir, "merge", "--quiet", "--no-ff", "--allow-unrelated-histories", "--no-commit", up);
  sh(dir, "commit", "--quiet", "-m", `update from base\n\nBase-commit: ${up}`);
  return sh(dir, "rev-parse", "HEAD");
}

test("an update merge exempts only itself and its base commits; a saved open high refuses whatever the exemption", async () => {
  const { dir } = repo();
  const merge = updateMerge(dir, "upstream");
  assert.equal(stopOf(dir), "");
  const file = recordPath(gitIn(dir), merge);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ commit: merge, findings: [{ id: 1, ...made("high") }] }));
  assert.match(stopOf(dir), /has 1 open high finding\(s\) \(ids 1/);
  write(dir, "app.js", "export const a = 9;\n");
  commit(dir, "our code beside the update");
  assert.match(stopOf(dir), /is not reviewed/);
  assert.equal((await securityReview(deps(dir, { code: 0, stdout: stream([]) }).d, BRANCH)).code, 0); // prettier-ignore
  assert.equal(stopOf(dir), "");
});

test("a merge of ours counts with what it changed against its parents: code in a resolution needs a review, a clean text merge does not", async () => {
  const { dir } = repo();
  /** Two text-only branches, both on the remote, merged into BRANCH. @param {string} n */
  const textBranches = (n) => {
    sh(dir, "checkout", "--quiet", "-b", `side${n}`);
    write(dir, `side${n}.md`, "# side\n");
    commit(dir, "side text");
    sh(dir, "checkout", "--quiet", BRANCH);
    write(dir, `main${n}.md`, "# main\n");
    commit(dir, "main text");
    sh(dir, "push", "--quiet", "origin", `side${n}`, BRANCH);
    sh(dir, "merge", "--quiet", "--no-ff", "--no-commit", `side${n}`);
  };
  textBranches("1");
  sh(dir, "commit", "--quiet", "-m", "clean text merge");
  assert.equal(stopOf(dir), "");
  textBranches("2");
  write(dir, "app.js", "export const a = 10;\n");
  sh(dir, "add", "app.js");
  sh(dir, "commit", "--quiet", "-m", "merge with a code edit in its resolution");
  assert.match(stopOf(dir), /is not reviewed/);
  assert.equal((await securityReview(deps(dir, { code: 0, stdout: stream([]) }).d, BRANCH)).code, 0); // prettier-ignore
  assert.equal(stopOf(dir), "");
});

test("pre-push reads only: each ref on its own, a deletion skipped, a tag peeled, a branch other than HEAD", async () => {
  const { dir } = repo();
  write(dir, "app.js", "export const a = 6;\n");
  const reviewed = commit(dir, "reviewed");
  await securityReview(deps(dir, { code: 0, stdout: stream([]) }).d, BRANCH);
  sh(dir, "checkout", "--quiet", "-b", "fix/2-alpha");
  write(dir, "app.js", "export const a = 7;\n");
  const other = commit(dir, "not reviewed");
  sh(dir, "tag", "-a", "-m", "t", "v1", reviewed);
  const tag = sh(dir, "rev-parse", "v1");
  const zero = "0".repeat(40);
  const lines = [`refs/heads/${BRANCH} ${reviewed} refs/heads/${BRANCH} ${zero}`, `refs/tags/v1 ${tag} refs/tags/v1 ${zero}`, `(delete) ${zero} refs/heads/gone ${reviewed}`].join("\n"); // prettier-ignore
  assert.deepEqual(prePushChecks(lines, "origin", gitIn(dir)).stops, []);
  const two = `${lines}\nrefs/heads/fix/2-alpha ${other} refs/heads/fix/2-alpha ${zero}`;
  const { stops } = prePushChecks(two, "origin", gitIn(dir));
  assert.equal(stops.length, 1);
  assert.match(stops[0] ?? "", new RegExp(`commit ${other.slice(0, 7)} is not reviewed\\. Run \`issuekit security-review fix/2-alpha\``)); // prettier-ignore
});

test("the review runs the measured flags, prompt and schema, with no key in its environment", () => {
  const a = reviewArgs();
  assert.deepEqual(a.slice(0, 18), ["-p", "/security-review", "--restricted", "--tools", "Read,Glob,Grep,Task,Bash", "--permission-mode", "dontAsk", "--permission-prompts", "none", "--strict-mcp-config", "--no-session-persistence", "--settings", '{"disableAllHooks":true,"bashOutputMaxChars":30000}', "--model", "sonnet", "--effort", "high", "--append-system-prompt"]); // prettier-ignore
  assert.equal(a[18], PROMPT);
  assert.deepEqual(a.slice(19, 24), ["--output-format", "stream-json", "--verbose", "--json-schema", a[23]]); // prettier-ignore
  const parsed = /** @type {unknown} */ (JSON.parse(a[23] ?? ""));
  const schema = /** @type {{ properties: { findings: { items: { properties: { severity: { enum: string[] } } } } } }} */ (parsed); // prettier-ignore
  assert.deepEqual(schema.properties.findings.items.properties.severity.enum, ["high", "medium", "low"]); // prettier-ignore
  assert.deepEqual(reviewEnv({ PATH: "/bin", HOME: "/h", USER: "u", ANTHROPIC_API_KEY: "x", OTHER: "y" }), { PATH: "/bin", HOME: "/h", USER: "u", DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1", GIT_ATTR_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1" }); // prettier-ignore
});

test("#303: a saved review without the current rules version: the push stops, no reason is written, a new run saves the version; an older open high still refuses", async () => {
  const { dir } = repo();
  write(dir, "app.js", "export const a = 11;\n");
  const sha = commit(dir, "change");
  const file = recordPath(gitIn(dir), sha);
  const { d, calls } = deps(dir, { code: 0, stdout: stream([made("high")]) });
  await securityReview(d, BRANCH);
  const saved = readRecord(file, sha);
  assert.ok(saved && saved !== "broken");
  assert.equal(saved.rules, REVIEW_RULES);
  // The same result, saved before the rules version existed: no open high, the same comparison.
  const old = { ...saved, findings: [{ ...made("low"), id: 1 }] };
  delete old.rules;
  writeFileSync(file, JSON.stringify(old));
  assert.match(stopOf(dir), /is not reviewed under the current review rules\. Run `issuekit security-review fix\/1-alpha`/); // prettier-ignore
  const why = await securityReview(d, BRANCH, { finding: "1", reason: "x" });
  assert.equal(why.code, 1);
  assert.match(why.lines.join("\n"), /made under older review rules; no reason was written/);
  const again = await securityReview(d, BRANCH);
  // The record is made again; its one part of the same content is reused (#345).
  assert.equal(calls.length, 1, again.lines.join("\n"));
  const now = readRecord(file, sha);
  assert.ok(now && now !== "broken");
  assert.equal(now.rules, REVIEW_RULES);
  // An older file with an open high still refuses.
  writeFileSync(file, JSON.stringify({ ...old, findings: [{ ...made("high"), id: 1 }] }));
  assert.match(stopOf(dir), /has 1 open high finding\(s\) \(ids 1/);
});

test("#303: a saved part counts only under the current rules version", () => {
  const gitDir = testTempDir("secrev-part-");
  const c = { commit: "a".repeat(40), target: "main", targetCommit: "b".repeat(40), base: "c".repeat(40), gitDir }; // prettier-ignore
  const answer = { findings: [], usage: {}, claude: "9.9.9" };
  savePart(c, "h1", answer);
  assert.deepEqual(readPart(c, "h1"), answer);
  const file = path.join(gitDir, "xenomoon-security", "parts", "h1.json");
  const parsed = /** @type {unknown} */ (JSON.parse(readFileSync(file, "utf8")));
  const v = /** @type {Record<string, unknown>} */ (parsed);
  assert.equal(v.rules, REVIEW_RULES);
  writeFileSync(file, JSON.stringify({ ...v, rules: REVIEW_RULES - 1 }));
  assert.equal(readPart(c, "h1"), null);
  delete v.rules;
  writeFileSync(file, JSON.stringify(v));
  assert.equal(readPart(c, "h1"), null);
});

test("an unreadable git folder or private file is never a pass", async () => {
  const { dir } = repo();
  write(dir, "app.js", "export const a = 8;\n");
  const sha = commit(dir, "change");
  const file = recordPath(gitIn(dir), sha);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "{ not json");
  assert.match(stopOf(dir), /is not reviewed \(its private file .* cannot be read\)/);
  writeFileSync(file, JSON.stringify({ commit: "f".repeat(40), findings: [] }));
  assert.match(stopOf(dir), /is not reviewed/);
  const noRepo = testTempDir("secrev-none-");
  assert.match(reviewStop(gitIn(noRepo), RANGE, "HEAD"), /could not be read/);
});
