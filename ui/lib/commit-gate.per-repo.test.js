// commit-gate.sh in a project with 2+ code repos (#198): each repo's commit is judged by that repo's
// own newest QA/review records (`code-repo:` line, written by stampCodeRepo), the issue-wide labels
// decide nothing, and an old record naming no repo asks. One repo: as before.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { codeRepoOf, stampCodeRepo } from "./issue-kinds.gate.js";
import {
  HOOK,
  childEnv,
  contentOf,
  decisionOf,
  initRepo,
  qaPass,
  reviewPass,
  skip,
  writeGh,
} from "./commit-gate-test-support.js";

const root = mkdtempSync(path.join(os.tmpdir(), "commit-gate-per-repo-"));
after(() => {
  rmSync(root, { recursive: true, force: true });
});

const A = "acme-co/alpha-app";
const B = "acme-co/alpha-site";

/** A repo at `dir` with one staged file: its HEAD and content id. @param {string} dir
 * @param {NodeJS.ProcessEnv} env */
function stagedRepo(dir, env) {
  initRepo(dir, path.basename(dir), env);
  writeFileSync(path.join(dir, "a.txt"), `${dir}\n`);
  assert.equal(spawnSync("git", ["-C", dir, "add", "a.txt"], { env }).status, 0);
  const sha = spawnSync("git", ["-C", dir, "rev-parse", "HEAD"], { env, encoding: "utf8" });
  return { dir, sha: sha.stdout.trim(), id: contentOf(dir, env) };
}

/** A workspace of the two repos alpha-app (A) and alpha-site (B), or one plain repo with `one`.
 * `run(which, comments, labels)` runs the gate for `issuekit commit 5` in that repo.
 * @param {string} label @param {{ one?: boolean }} [o] */
function project(label, o = {}) {
  const ws = path.join(root, label);
  const bin = path.join(root, `${label}-bin`);
  const fixture = path.join(root, `${label}-issue.json`);
  mkdirSync(bin);
  const env = childEnv(bin);
  writeGh(bin, fixture);
  if (!o.one) {
    mkdirSync(path.join(ws, ".xenomoon"), { recursive: true });
    const repos = [A, B].map((r) => {
      const name = r.split("/")[1] ?? "";
      return { name, path: name, remote: `git@github.com:${r}.git` };
    });
    writeFileSync(path.join(ws, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  }
  const a = stagedRepo(o.one ? ws : path.join(ws, "alpha-app"), env);
  const b = o.one ? a : stagedRepo(path.join(ws, "alpha-site"), env);
  /** @param {"a" | "b"} which @param {string[]} comments @param {string[]} labels */
  const run = (which, comments, labels) => {
    const issue = { labels: labels.map((name) => ({ name })), comments: comments.map((body) => ({ body })) }; // prettier-ignore
    writeFileSync(fixture, JSON.stringify(issue));
    const cwd = (which === "a" ? a : b).dir;
    const r = spawnSync("bash", [HOOK], {
      input: JSON.stringify({ tool_input: { command: "git commit -m x" }, cwd, xenomoon_issue: 5 }),
      cwd,
      env,
      encoding: "utf8",
    });
    return decisionOf(r);
  };
  return { a, b, run };
}

/** The QA and review passes of `r`, stamped with `repo` (none when `repo` is ""). @param {{ sha: string, id: string }} r @param {string} repo */
const passes = (r, repo) =>
  [qaPass(r.sha, r.id), reviewPass(r.sha, r.id)].map((t) => (repo ? stampCodeRepo(t, repo) : t));

test("commit-gate #198: B's newer QA block and the qa:blocked label do not stop A's commit; B's commit is denied", { skip }, () => {
  const p = project("block");
  const comments = [...passes(p.a, A), ...passes(p.b, B), stampCodeRepo(`## 🧪 QA — BLOCKED\n\nno\n\nqa-blocked-at: ${p.b.sha}`, B)]; // prettier-ignore
  const labels = ["qa:blocked", "review:pass"];
  const ra = p.run("a", comments, labels);
  assert.equal(ra.decision, "allow", ra.reason);
  const rb = p.run("b", comments, labels);
  assert.equal(rb.decision, "deny", rb.reason);
  assert.match(rb.reason, /NEWEST QA verdict .* is BLOCKED/);
}); // prettier-ignore

test("commit-gate #198: A's review evidence after B's verdict does not make B's gate ask; inside A the order rule holds", { skip }, () => {
  const p = project("evidence");
  const evidence = stampCodeRepo("## 🔎 CODEX REVIEW\n\nfound a hole", A);
  const comments = [...passes(p.a, A), ...passes(p.b, B), evidence];
  const rb = p.run("b", comments, ["qa:pass", "review:pass"]);
  assert.equal(rb.decision, "allow", rb.reason);
  const ra = p.run("a", comments, ["qa:pass", "review:pass"]);
  assert.equal(ra.decision, "ask", ra.reason);
  assert.match(ra.reason, /landed AFTER the lane's own verdict/);
}); // prettier-ignore

test("commit-gate #198: with 2 repos no verdict of this repo is a missing pass, whatever the labels say", { skip }, () => {
  const p = project("missing");
  const r = p.run("a", passes(p.b, B), ["qa:pass", "review:pass"]);
  assert.equal(r.decision, "deny", r.reason);
  assert.match(r.reason, /has no QA and review verdict for acme-co\/alpha-app/);
}); // prettier-ignore

/** The ONE table of comment bodies both readers must agree on: [body, code repo lower-cased]. */
const READS = /** @type {[string, string | null][]} */ ([
  ["## 🧪 QA — PASS\n\ncode-repo: acme-co/Alpha-App\nqa-verified: x", "acme-co/alpha-app"],
  ["head\r\ncode-repo: acme-co/alpha-app\r\nqa-verified: x", "acme-co/alpha-app"],
  ["head\rcode-repo: acme-co/alpha-app\rqa-verified: x", "acme-co/alpha-app"],
  ["text code-repo: acme-co/alpha-app", null],
  ["> code-repo: acme-co/alpha-app", null],
  ["old record, no line", null],
  ["code-repo: acme-co/alpha-app\n```\ncode-repo: acme-co/alpha-site\n```", "acme-co/alpha-app"],
  ["```md\r\ncode-repo: acme-co/alpha-site\r\n```", null],
  ["code-repo: acme-co/alpha-app\n\ncode-repo: acme-co/alpha-site", null],
  ["code-repo: acme-co/alpha-app\ncode-repo: ACME-CO/alpha-app", "acme-co/alpha-app"],
  ["code-repo: acme-co/alpha-app \t", "acme-co/alpha-app"],
]);

test("commit-gate #198: the hook's jq reader and codeRepoOf give the same repo for every body of one table", { skip }, () => {
  const hook = readFileSync(HOOK, "utf8");
  const def = /^CODE_REPO_JQ='([^']*)'$/m.exec(hook)?.[1] ?? "";
  assert.ok(def, "CODE_REPO_JQ not found in the hook");
  const bodies = JSON.stringify(READS.map(([b]) => b));
  const r = spawnSync("jq", ["-c", `${def} map(code_repo)`], { input: bodies, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const want = READS.map(([, repo]) => repo);
  assert.deepEqual(JSON.parse(r.stdout), want, "jq");
  assert.deepEqual(READS.map(([b]) => codeRepoOf(b)?.toLowerCase() ?? null), want, "codeRepoOf");
}); // prettier-ignore

test("commit-gate #198: an unmarked newest verdict asks with 2 repos and passes in one repo as today", { skip }, () => {
  const two = project("unmarked");
  const r2 = two.run("a", passes(two.a, ""), ["qa:pass", "review:pass"]);
  assert.equal(r2.decision, "ask", r2.reason);
  assert.match(r2.reason, /names no repo .* Record it again from acme-co\/alpha-app's folder/);
  const one = project("one", { one: true });
  const r1 = one.run("a", passes(one.a, ""), ["qa:pass", "review:pass"]);
  assert.equal(r1.decision, "allow", r1.reason);
}); // prettier-ignore
