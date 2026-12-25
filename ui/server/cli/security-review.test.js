// The security review of a change (#255) over throwaway git repos from mkdtemp: the Claude runner
// is a fake (no test starts `claude` or reaches the network), every finding is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { exemptFile, gitIn, prePushChecks, readRecord, recordPath, reviewCheck, reviewStop } from "./security-review.js"; // prettier-ignore
import { lastLineRead, PROMPT, readReview, reviewArgs, reviewEnv } from "./security-review.run.js"; // prettier-ignore
import { securityReview } from "./security-review.cli.js";

// No user or system git config reaches the throwaway repos (signing, hooks, templates).
process.env.GIT_CONFIG_GLOBAL = os.devNull;
process.env.GIT_CONFIG_NOSYSTEM = "1";

const BRANCH = "fix/1-alpha";

/** @param {string} dir @param {string[]} args */
const sh = (dir, ...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();

/** A work repo with a local bare `origin` holding main (one code file), and the branch BRANCH
 * checked out. @returns {{ dir: string, root: string }} */
function repo() {
  const root = mkdtempSync(path.join(os.tmpdir(), "secrev-test-"));
  const dir = path.join(root, "work");
  const bare = path.join(root, "origin.git");
  sh(root, "init", "--quiet", "--bare", "-b", "main", bare);
  sh(root, "init", "--quiet", "-b", "main", dir);
  sh(dir, "config", "user.name", "alpha");
  sh(dir, "config", "user.email", "alpha@example.invalid");
  write(dir, "app.js", "export const a = 1;\n");
  commit(dir, "base");
  sh(dir, "remote", "add", "origin", bare);
  sh(bare, "fetch", "--quiet", dir, "main:main");
  sh(dir, "fetch", "--quiet", "origin");
  sh(dir, "checkout", "--quiet", "-b", BRANCH);
  return { dir, root };
}
/** @param {string} dir @param {string} name @param {string} text */
function write(dir, name, text) {
  mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  writeFileSync(path.join(dir, name), text);
}
/** @param {string} dir @param {string} msg */
function commit(dir, msg) {
  sh(dir, "add", "-A");
  sh(dir, "commit", "--quiet", "-m", msg);
  return sh(dir, "rev-parse", "HEAD");
}

/** A run record: an init line and the last result line. @param {unknown[]} findings
 * @param {Record<string, unknown>} [over] the result line's fields */
const stream = (findings, over = {}) =>
  [
    { type: "system", subtype: "init", claude_code_version: "9.9.9" },
    { type: "result", is_error: false, structured_output: { findings }, usage: { output_tokens: 5 }, total_cost_usd: 0.1, duration_ms: 1000, ...over }, // prettier-ignore
  ].map((l) => JSON.stringify(l)).join("\n"); // prettier-ignore

/** A made-up finding. @param {"high" | "medium" | "low"} severity */
const made = (severity) => ({ severity, confidence: 9, file: "app.js", line: 1, title: "made-up", why: "made-up", fix: "made-up" }); // prettier-ignore

/** The command's deps with a fake Claude answering `out`. @param {string} dir
 * @param {{ code: number | null, stdout: string, error?: string }} out */
function deps(dir, out) {
  /** @type {import("./weekly-health.js").ClaudeCall[]} */ const calls = [];
  return {
    calls,
    d: {
      git: gitIn(dir),
      runClaude: async (/** @type {import("./weekly-health.js").ClaudeCall} */ c) => (calls.push(c), out), // prettier-ignore
      env: { PATH: "/bin", HOME: "/h", USER: "u", ANTHROPIC_API_KEY: "x", OTHER: "y" },
      now: () => new Date("2026-12-25T00:00:00Z"),
      target: () => "main",
    },
  };
}
const RANGE = { old: `refs/remotes/origin/${BRANCH}`, remote: "origin", branch: BRANCH };
/** @param {string} dir */
const stopOf = (dir) => reviewStop(gitIn(dir), RANGE, `refs/heads/${BRANCH}`);

test("a code commit: not reviewed is refused naming the command; reviewed clean passes; the file is 0600 in a 0700 folder under the git dir", async (t) => {
  const { dir, root } = repo();
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
  write(dir, "app.js", "export const a = 2;\n");
  const sha = commit(dir, "change");
  assert.match(stopOf(dir), /is not reviewed\. Run `issuekit security-review fix\/1-alpha`/);
  const { d, calls } = deps(dir, { code: 0, stdout: stream([]) });
  const out = await securityReview(d, BRANCH);
  assert.equal(out.code, 0, out.lines.join("\n"));
  assert.equal(calls.length, 1);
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

test("an open high refuses with ids and the file, never the title; a reason lets it pass; medium and low pass and are shown", async (t) => {
  const { dir, root } = repo();
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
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

test("a changed commit (amend, rebase) has a new id: refused again, the old reason does not count", async (t) => {
  const { dir, root } = repo();
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
  write(dir, "app.js", "export const a = 4;\n");
  commit(dir, "change");
  const { d } = deps(dir, { code: 0, stdout: stream([made("high")]) });
  await securityReview(d, BRANCH);
  await securityReview(d, BRANCH, { finding: "1", reason: "owner said yes" });
  assert.equal(stopOf(dir), "");
  sh(dir, "commit", "--quiet", "--amend", "-m", "change, reworded");
  assert.match(stopOf(dir), /is not reviewed/);
});

test("Claude did not finish (exit, time limit, big diff not read to its end): exit 1, nothing saved, push still refused", async (t) => {
  const { dir, root } = repo();
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
  write(dir, "app.js", `${"export const big = 'made-up padding line';\n".repeat(900)}`);
  const sha = commit(dir, "big change");
  const bad = [
    { code: 1, stdout: stream([]) },
    { code: null, stdout: "", error: "stopped after 14 minutes" },
    { code: 0, stdout: stream([]) }, // over 30 KB and no Read of the saved diff
  ];
  for (const out of bad) {
    const r = await securityReview(deps(dir, out).d, BRANCH);
    assert.equal(r.code, 1);
    assert.match(r.lines.join("\n"), /did not finish: .*run `issuekit security-review fix\/1-alpha` again later, or make the change smaller/); // prettier-ignore
    assert.equal(existsSync(recordPath(gitIn(dir), sha)), false);
  }
  assert.match(stopOf(dir), /is not reviewed/);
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

test("no review needed: only text, styles, images or tests, and an update from a base repo; .svg and unknown kinds are code", async (t) => {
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
  const { dir, root } = repo();
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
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

test("an empty diff against the target and nothing sent start no Claude", async (t) => {
  const { dir, root } = repo();
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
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

test("an update merge exempts only itself and its base commits; a saved open high refuses whatever the exemption", async (t) => {
  const { dir, root } = repo();
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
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

test("a merge of ours counts with what it changed against its parents: code in a resolution needs a review, a clean text merge does not", async (t) => {
  const { dir, root } = repo();
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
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

test("pre-push reads only: each ref on its own, a deletion skipped, a tag peeled, a branch other than HEAD", async (t) => {
  const { dir, root } = repo();
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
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
  assert.deepEqual(a.slice(0, 18), ["-p", "/security-review", "--restricted", "--tools", "Read,Glob,Grep,Task,Bash", "--permission-mode", "dontAsk", "--permission-prompts", "none", "--strict-mcp-config", "--no-session-persistence", "--settings", '{"disableAllHooks":true}', "--model", "sonnet", "--effort", "high", "--append-system-prompt"]); // prettier-ignore
  assert.equal(a[18], PROMPT);
  assert.deepEqual(a.slice(19, 24), ["--output-format", "stream-json", "--verbose", "--json-schema", a[23]]); // prettier-ignore
  const parsed = /** @type {unknown} */ (JSON.parse(a[23] ?? ""));
  const schema = /** @type {{ properties: { findings: { items: { properties: { severity: { enum: string[] } } } } } }} */ (parsed); // prettier-ignore
  assert.deepEqual(schema.properties.findings.items.properties.severity.enum, ["high", "medium", "low"]); // prettier-ignore
  assert.deepEqual(reviewEnv({ PATH: "/bin", HOME: "/h", USER: "u", ANTHROPIC_API_KEY: "x", OTHER: "y" }), { PATH: "/bin", HOME: "/h", USER: "u", DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1" }); // prettier-ignore
});

test("an unreadable git folder or private file is never a pass", async (t) => {
  const { dir, root } = repo();
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
  });
  write(dir, "app.js", "export const a = 8;\n");
  const sha = commit(dir, "change");
  const file = recordPath(gitIn(dir), sha);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "{ not json");
  assert.match(stopOf(dir), /is not reviewed \(its private file .* cannot be read\)/);
  writeFileSync(file, JSON.stringify({ commit: "f".repeat(40), findings: [] }));
  assert.match(stopOf(dir), /is not reviewed/);
  const noRepo = mkdtempSync(path.join(os.tmpdir(), "secrev-none-"));
  t.after(() => {
    rmSync(noRepo, { recursive: true, force: true });
  });
  assert.match(reviewStop(gitIn(noRepo), RANGE, "HEAD"), /could not be read/);
});
