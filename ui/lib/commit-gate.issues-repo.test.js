// commit-gate.sh in a project whose issues live in another repo (#140): the issue is read with
// `-R <issuesRepo>`, the messages name it as `(issue N)`, and a `(#N)` subject asks. The `gh`
// stand-in logs its argv; an issue of the same number in the code repo's fixture is never judged.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import {
  GREEN,
  HOOK,
  ISSUES_REPO,
  acmeRepo,
  childEnv,
  contentOf,
  decisionOf,
  qaPass,
  reviewPass,
  skip,
  writeGhByRepo,
} from "./commit-gate-test-support.js";

const root = mkdtempSync(path.join(os.tmpdir(), "commit-gate-issues-"));
after(() => {
  rmSync(root, { recursive: true, force: true });
});

/** @param {string[]} labels @param {string[]} comments */
const issueJson = (labels, comments) =>
  JSON.stringify({
    labels: labels.map((name) => ({ name })),
    comments: comments.map((body) => ({ body })),
  });

/** A fresh acme-api repo (with an issues repo unless `issuesRepo` is ""), and a runner for the gate in
 * it. `code` and `issues` say what issue 5 of each repo holds: "green", "blocked" (a newest QA
 * block), "bare" (no pipeline state) or "" (unreadable). By default the issues repo's #5 is green
 * for HEAD and the code repo's #5 is QA-blocked, so judging the code repo denies.
 * @param {string} label
 * @param {{ issuesRepo?: string, code?: string, issues?: string }} [o] */
function fixture(label, o = {}) {
  const dir = path.join(root, label);
  const bin = path.join(root, `${label}-bin`);
  const log = path.join(root, `${label}-gh.log`);
  mkdirSync(bin);
  const env = childEnv(bin);
  acmeRepo(dir, "init", env, o.issuesRepo ?? ISSUES_REPO);
  writeFileSync(path.join(dir, "a.txt"), "a\n");
  assert.equal(spawnSync("git", ["-C", dir, "add", "a.txt"], { env }).status, 0);
  const sha = spawnSync("git", ["-C", dir, "rev-parse", "HEAD"], {
    env,
    encoding: "utf8",
  }).stdout.trim();
  const id = contentOf(dir, env);
  const passes = [qaPass(sha, id), reviewPass(sha, id)];
  /** @type {Record<string, string>} */
  const states = {
    green: issueJson(GREEN, passes),
    blocked: issueJson(GREEN, [...passes, "## 🧪 QA — blocked\n\nno"]),
    bare: issueJson([], []),
    "": "",
  };
  const files = [path.join(root, `${label}-code.json`), path.join(root, `${label}-issues.json`)];
  /** Change what issue 5 holds in each repo. @param {string} code @param {string} issues */
  const set = (code, issues) => {
    writeFileSync(files[0] ?? "", states[code] ?? "");
    writeFileSync(files[1] ?? "", states[issues] ?? "");
  };
  set(o.code ?? (o.issuesRepo === "" ? "green" : "blocked"), o.issues ?? "green");
  writeGhByRepo(bin, log, files[0] ?? "", files[1] ?? "");
  /** @param {string} command @param {object} [extra] */
  const run = (command, extra) => {
    rmSync(log, { force: true });
    const r = spawnSync("bash", [HOOK], {
      input: JSON.stringify({ tool_input: { command }, cwd: dir, ...extra }),
      cwd: dir,
      env,
      encoding: "utf8",
    });
    const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
    return { ...decisionOf(r), calls };
  };
  return { run, set, dir };
}

/** @param {string} label @param {string} command
 * @param {Parameters<typeof fixture>[1] & { extra?: object }} [o] */
const gate = (label, command, o = {}) => fixture(label, o).run(command, o.extra);

const VIEW_R = `issue view 5 -R ${ISSUES_REPO} --json labels,comments`;

test("commit-gate #140: an (issue N) commit reads the issue in the issues repo", { skip }, () => {
  const r = gate("words", 'git commit -m "fix: x (issue 5)"');
  assert.deepEqual(r.calls, [VIEW_R]);
  assert.equal(r.decision, "allow", r.reason);
});

test(
  "commit-gate #140: a (#N) subject in a two-repo project asks, naming (issue N)",
  { skip },
  () => {
    const r = gate("hash-refused", 'git commit -m "fix: x (#5)"');
    assert.equal(r.decision, "ask");
    assert.match(r.reason, /"#5".*names issues as \(issue N\): write \(issue 5\)/);
    assert.match(r.reason, /issuekit commit <N> -m "<subject> \(issue N\)"/);
    assert.deepEqual(r.calls, [], "no issue is read for a refused reference");
  },
);

test("commit-gate #140: issuekit commit's issue is read in the issues repo", { skip }, () => {
  const r = gate("xm", "git commit -m anything", { extra: { xenomoon_issue: 5 } });
  assert.deepEqual(r.calls, [VIEW_R]);
  assert.equal(r.decision, "allow", r.reason);
});

test(
  "commit-gate #140: an unreadable issue in the issues repo names it as (issue N)",
  { skip },
  () => {
    const r = gate("unread", 'git commit -m "fix: x (issue 5)"', { issues: "" });
    assert.deepEqual(r.calls, [VIEW_R]);
    assert.equal(r.decision, "ask");
    assert.match(r.reason, /^Commit cites \(issue 5\) but the issue could not be read/);
  },
);

test(
  "commit-gate #140: same number in two repos: only the issues repo's issue decides",
  { skip },
  () => {
    const f = fixture("dir");
    /** @type {[string, object | undefined][]} */
    const cases = [
      ['git commit -m "fix: x (issue 5)"', undefined],
      ["git commit -m anything", { xenomoon_issue: 5 }],
    ];
    for (const [command, extra] of cases) {
      // Twin 1: code repo blocked, issues repo green -> allow.
      f.set("blocked", "green");
      const ok = f.run(command, extra);
      assert.equal(ok.decision, "allow", ok.reason);
      assert.deepEqual(ok.calls, [VIEW_R]);
      // Twin 2: code repo green, issues repo QA-blocked -> deny.
      f.set("green", "blocked");
      const no = f.run(command, extra);
      assert.equal(no.decision, "deny", no.reason);
      assert.match(no.reason, /NEWEST QA verdict/);
      assert.deepEqual(no.calls, [VIEW_R]);
      // Twin 3: code repo green, issues repo has no pipeline state -> ask, naming (issue 5).
      f.set("green", "bare");
      const bare = f.run(command, extra);
      assert.equal(bare.decision, "ask");
      assert.match(bare.reason, /^Commit cites \(issue 5\), but that issue carries no pipeline/);
      assert.doesNotMatch(bare.reason, /\(#5\)/);
      assert.deepEqual(bare.calls, [VIEW_R]);
    }
  },
);

test(
  "commit-gate #140: no github block: one table, never an -R, today's decisions",
  { skip },
  () => {
    const f = fixture("table", { issuesRepo: "" });
    const VIEW = "issue view 5 --json labels,comments";
    /** @type {[string, object | undefined, string, string[]][]} */
    const table = [
      ['git commit -m "fix: x (#5)"', undefined, "allow", [VIEW]],
      [`git -C ${f.dir} commit -m "fix: x (#5)"`, undefined, "allow", [VIEW]],
      ["git commit -m anything", { xenomoon_issue: 5 }, "allow", [VIEW]],
      ['git commit -m "fix: x (issue 5)"', undefined, "ask", []],
      ['git commit -m "chore: no issue"', undefined, "ask", []],
    ];
    for (const [command, extra, decision, calls] of table) {
      const r = f.run(command, extra);
      assert.equal(r.decision, decision, `${command}: ${r.reason}`);
      assert.deepEqual(r.calls, calls, command);
      assert.ok(!r.calls.join("\n").includes("-R"), command);
    }
  },
);

test(
  "commit-gate #140: a deny in a two-repo project names issue 5 (issues repo), never a bare #5; no block keeps #5",
  { skip },
  () => {
    const two = gate("deny-name", 'git commit -m "fix: x (issue 5)"', { issues: "blocked" });
    assert.equal(two.decision, "deny", two.reason);
    assert.match(
      two.reason,
      new RegExp(`^Gate: the NEWEST QA verdict on issue 5 \\(${ISSUES_REPO}\\) is BLOCKED`),
    );
    assert.doesNotMatch(two.reason, /#5/);
    const one = gate("deny-hash", 'git commit -m "fix: x (#5)"', {
      issuesRepo: "",
      code: "blocked",
    });
    assert.equal(one.decision, "deny", one.reason);
    assert.match(one.reason, /^Gate: the NEWEST QA verdict on #5 is BLOCKED \(the labels/);
  },
);
