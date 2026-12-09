// commit-gate.sh in a project whose issues live in another repo (#140): `issuekit commit`'s issue
// is read with `-R <issuesRepo>` and the messages name it as `(issue N)`; a typed commit is refused
// before any issue is read (#138). The `gh` stand-in logs its argv; an issue of the same number in
// the code repo's fixture is never judged.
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

/** @param {string[]} labels @param {string[]} comments @param {string} [body] the issue body */
const issueJson = (labels, comments, body) =>
  JSON.stringify({
    labels: labels.map((name) => ({ name })),
    comments: comments.map((body) => ({ body })),
    ...(body === undefined ? {} : { body }),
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
    nocommit: issueJson(GREEN, passes, "## Contract\n\nHow far: no commit\n"),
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

const VIEW_R = `issue view 5 -R ${ISSUES_REPO} --json labels,comments,body`;
/** The payload field issuekit commit hands the gate. */
const XM = { xenomoon_issue: 5 };

test("commit-gate #138/#140: a typed commit in a two-repo project is refused, no issue read", { skip }, () => {
  const f = fixture("typed");
  for (const command of ['git commit -m "fix: x (issue 5)"', 'git commit -m "fix: x (#5)"']) {
    const r = f.run(command);
    assert.equal(r.decision, "deny", command);
    assert.match(r.reason, /^Typed git commit is refused/);
    assert.deepEqual(r.calls, [], command);
  }
}); // prettier-ignore

test("commit-gate #140: issuekit commit's issue is read in the issues repo", { skip }, () => {
  const r = gate("xm", "git commit -m anything", { extra: { xenomoon_issue: 5 } });
  assert.deepEqual(r.calls, [VIEW_R]);
  assert.equal(r.decision, "allow", r.reason);
});

test(
  "commit-gate #140: an unreadable issue in the issues repo names it as (issue N)",
  { skip },
  () => {
    const r = gate("unread", "git commit -m anything", { issues: "", extra: XM });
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
    const cases = [["git commit -m anything", XM]];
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
  "commit-gate #151: a two-repo project: the issues repo's How far: no commit denies green evidence",
  { skip },
  () => {
    const f = fixture("howfar");
    const ok = f.run("git commit -m anything", XM);
    assert.equal(ok.decision, "allow", ok.reason);
    f.set("blocked", "nocommit");
    const no = f.run("git commit -m anything", XM);
    assert.equal(no.decision, "deny", no.reason);
    assert.match(no.reason, /^Gate: Issue #5 has "How far: no commit", so a commit is past/);
    assert.match(no.reason, /stays uncommitted for the owner/);
    assert.doesNotMatch(no.reason, /NEWEST QA verdict/);
    assert.deepEqual(no.calls, [VIEW_R]);
  },
);

test(
  "commit-gate #140: no github block: one table, never an -R, today's decisions",
  { skip },
  () => {
    const f = fixture("table", { issuesRepo: "" });
    const VIEW = "issue view 5 --json labels,comments,body";
    /** @type {[string, object | undefined, string, string[]][]} */
    const table = [
      ['git commit -m "fix: x (#5)"', undefined, "deny", []],
      [`git -C ${f.dir} commit -m "fix: x (#5)"`, undefined, "deny", []],
      ["git commit -m anything", XM, "allow", [VIEW]],
      ['git commit -m "fix: x (issue 5)"', undefined, "deny", []],
      ['git commit -m "chore: no issue"', undefined, "deny", []],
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
    const two = gate("deny-name", "git commit -m x", { issues: "blocked", extra: XM });
    assert.equal(two.decision, "deny", two.reason);
    assert.match(
      two.reason,
      new RegExp(`^Gate: the NEWEST QA verdict on issue 5 \\(${ISSUES_REPO}\\) is BLOCKED`),
    );
    assert.doesNotMatch(two.reason, /#5/);
    const one = gate("deny-hash", "git commit -m x", {
      issuesRepo: "",
      code: "blocked",
      extra: XM,
    });
    assert.equal(one.decision, "deny", one.reason);
    assert.match(one.reason, /^Gate: the NEWEST QA verdict on #5 is BLOCKED \(the labels/);
  },
);

test(
  "commit-gate #140: settings the gate cannot read ask on issuekit commit, naming the file; no issue is read",
  { skip },
  () => {
    const f = fixture("broken");
    writeFileSync(path.join(f.dir, ".xenomoon", "settings.json"), `{ "github": { not json`);
    const r = f.run("git commit -m x", XM);
    assert.equal(r.decision, "ask", r.reason);
    assert.match(r.reason, /^The gate could not tell which repo holds issue 5 \(.*settings/);
    assert.deepEqual(r.calls, []);
  },
);
