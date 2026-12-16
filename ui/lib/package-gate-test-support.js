// Test support (#179): the real fixtures and the ONE case table both package-gate surfaces run (the
// web gate, ui-control.packages.test.js; the hook, consequential-gate.packages.test.js). Built on
// import: a plain checkout P (on main, pr-into-main) with worktrees for #179, #180, #181; a workspace
// W (no git at the root) with a child `app` and a child `old` that still holds its own board; and
// two push-to-main projects, M (one issue at Build) and M2 (two).
import { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const root = mkdtempSync(path.join(tmpdir(), "xm-package-gate-"));
after(() => {
  rmSync(root, { recursive: true, force: true });
});

/** The approved Design's External line of #179 (and #182, the old board's issue). */
export const EXTERNAL =
  "node:fs and git; package: add dev left-pad@1.3.0 package: remove dev old-dep@1.0.0 package: remove dev both-dep@2.0.0"; // prettier-ignore
/** The package.json of every checkout: old-dep in one list, both-dep in two. */
export const PKG = {
  devDependencies: { "old-dep": "1.0.0", "both-dep": "2.0.0" },
  peerDependencies: { "both-dep": "2.0.0" },
};
/** A worker's refusal: it names the tasks call that opens the owner's wait card (#179 slice 4). */
export const WORKER_DENY = /^A package change the approved Design does not name, and a worker cannot ask here\.[\s\S]*op: "flow", issue: \d+, to: "waiting-owner", package: \{ command: "/; // prettier-ignore

/** @param {string[]} args @param {string} cwd */
const git = (args, cwd) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, encoding: "utf8" }); // prettier-ignore
  assert.equal(r.status, 0, r.stderr);
};
/** @param {string} file @param {unknown} value */
const writeJSON = (file, value) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};
/** A flow task of the board. @param {string} issue @param {string} at @param {string} external
 * @param {object} [answers] the owner's packageYes / packageNo on it (#179) */
const flow = (issue, at, external = EXTERNAL, answers = {}) => ({
  id: `flow-${issue}`,
  kind: "flow",
  title: `#${issue} · x`,
  status: "todo",
  flow: { issue, at, design: { lines: { external }, slices: [], approvedAt: "2026-12-16T00:00:00Z" }, ...answers }, // prettier-ignore
});
/** @param {string} dir @param {unknown[]} tasks */
const board = (dir, tasks) => {
  writeJSON(path.join(dir, ".xenomoon", "tasks.json"), tasks);
};
/** @param {string} dir @param {string} way */
const ways = (dir, way) => {
  writeJSON(path.join(dir, ".xenomoon", "settings.json"), { waysOfWorking: { way, main: "main", goLive: "none" } }); // prettier-ignore
};
/** A git repo at `dir` on `branch` with package.json committed. @param {string} dir @param {string} branch */
const repo = (dir, branch) => {
  mkdirSync(dir, { recursive: true });
  git(["init", "-b", branch], dir);
  writeJSON(path.join(dir, "package.json"), PKG);
  git(["add", "package.json"], dir);
  git(["commit", "-m", "base"], dir);
};

export const P = path.join(root, "plain");
repo(P, "main");
ways(P, "pr-into-main");
/** A linked worktree of P on the branch of issue `n`. @param {string} n */
const worktree = (n) => {
  const dir = path.join(root, `wt${n}`);
  git(["worktree", "add", "-b", `fix/${n}-x`, dir], P);
  return dir;
};
export const WT179 = worktree("179");
export const WT180 = worktree("180");
export const WT181 = worktree("181");
export const WT186 = worktree("186");
export const WT187 = worktree("187");
export const WT188 = worktree("188");
/** The owner's answers on the wait card (#179 slice 4), each one exact command run in P (the hub's
 * folder and the hook's cwd alike): Yes on #179 at Build and on #186 at Fix, No on #187 at Build. */
export const YES_CMD = `cd ${WT179} && npm i -D -E yes-pad@1.0.0`;
export const FIX_YES_CMD = `cd ${WT186} && npm i -D -E yes-pad@1.0.0`;
export const NO_CMD = `cd ${WT187} && npm i -D -E no-pad@1.0.0`;
/** A No on #188 for a command its approved Design names: the No still wins. */
export const NO_DESIGNED_CMD = `cd ${WT188} && npm i -D -E left-pad@1.3.0`;
board(P, [
  flow("179", "build", EXTERNAL, { packageYes: { command: YES_CMD, cwd: P } }),
  flow("180", "design"),
  flow("181", "build", "package: add dev other@1.0.0"),
  flow("186", "fix", EXTERNAL, { packageYes: { command: FIX_YES_CMD, cwd: P } }),
  flow("187", "build", EXTERNAL, { packageNo: { command: NO_CMD, cwd: P } }),
  flow("188", "build", EXTERNAL, { packageNo: { command: NO_DESIGNED_CMD, cwd: P } }),
]);

export const W = path.join(root, "ws");
writeJSON(path.join(W, ".xenomoon", "workspace.json"), {
  version: 1,
  repos: [
    { name: "app", path: "app", remote: "git@github.com:o/app.git" },
    { name: "old", path: "old", remote: "git@github.com:o/old.git" },
  ],
});
board(W, [flow("179", "build")]);
export const APP = path.join(W, "app");
repo(APP, "fix/179-x");
/** A workspace child whose board was never merged into the root's. */
export const OLD = path.join(W, "old");
repo(OLD, "fix/182-x");
board(OLD, [flow("182", "build")]);

export const M = path.join(root, "main-one");
repo(M, "main");
ways(M, "push-to-main");
board(M, [flow("179", "build")]);
export const M2 = path.join(root, "main-two");
repo(M2, "main");
ways(M2, "push-to-main");
board(M2, [flow("179", "build"), flow("183", "build")]);

/** One case: the command run in `dir` (the hook's cwd) of the project bound at `project`, by a
 * worker or the main session; `want` the gate's answer; `hook` one of the few cases spawned on the
 * hook; `says` what the refusal or question must show (default for a worker's refusal: WORKER_DENY);
 * `hookOnly` a case the hub cannot express (it has no Bash cwd: its folder is always the project).
 * @typedef {{ name: string, dir: string, project: string, cmd: string, agent: "worker" | "main", want: "allow" | "deny" | "ask", hook?: boolean, says?: RegExp, hookOnly?: boolean }} PackageCase */

const ADD = "npm i -D -E left-pad@1.3.0";
/** The main session's question: the command, why it does not match, the External line. */
const SHOWN = new RegExp(`Command: (cd \\S+ && )?npm i -D -E right-pad@1\\.0\\.0\\nWhy it does not match: .+\\nThe Design's External line: ${EXTERNAL.replace(/[.@]/g, "\\$&")}\\n`); // prettier-ignore
/** The refusal after the owner's No: no tasks call (no new card). */
const SAID_NO = /^The owner said no to this command(?![\s\S]*waiting-owner)/;
/** @type {PackageCase[]} */
export const CASES = [
  { name: "named add runs for a worker", dir: WT179, project: P, cmd: ADD, agent: "worker", want: "allow", hook: true }, // prettier-ignore
  { name: "named add runs for the main session", dir: WT179, project: P, cmd: "pnpm add -D -E left-pad@1.3.0", agent: "main", want: "allow", hook: true }, // prettier-ignore
  { name: "unnamed package still denied for a worker", dir: WT179, project: P, cmd: "npm i -D -E right-pad@1.0.0", agent: "worker", want: "deny", hook: true }, // prettier-ignore
  { name: "wrong version denied", dir: WT179, project: P, cmd: "npm i -D -E left-pad@1.2.0", agent: "worker", want: "deny" }, // prettier-ignore
  { name: "missing exact flag denied", dir: WT179, project: P, cmd: "npm i -D left-pad@1.3.0", agent: "worker", want: "deny" }, // prettier-ignore
  { name: "issue not at Build denied", dir: WT180, project: P, cmd: ADD, agent: "worker", want: "deny" }, // prettier-ignore
  { name: "branch of another issue denied", dir: WT181, project: P, cmd: ADD, agent: "worker", want: "deny" }, // prettier-ignore
  { name: "named removal in one list runs", dir: WT179, project: P, cmd: "yarn remove old-dep", agent: "worker", want: "allow" }, // prettier-ignore
  { name: "removal in dev + peer denied", dir: WT179, project: P, cmd: "npm uninstall -D both-dep", agent: "worker", want: "deny" }, // prettier-ignore
  { name: "cd <worktree> && npm i runs from the main checkout", dir: P, project: P, cmd: `cd ${WT179} && ${ADD}`, agent: "worker", want: "allow", hook: true }, // prettier-ignore
  { name: "bare install on main under pr-into-main asks the main session", dir: P, project: P, cmd: ADD, agent: "main", want: "ask" }, // prettier-ignore
  { name: "workspace child runs", dir: APP, project: W, cmd: ADD, agent: "worker", want: "allow", hook: true }, // prettier-ignore
  { name: "workspace root, bare: no branch, denied", dir: W, project: W, cmd: ADD, agent: "worker", want: "deny" }, // prettier-ignore
  { name: "workspace root, cd into the child: runs", dir: W, project: W, cmd: `cd ${APP} && ${ADD}`, agent: "worker", want: "allow", hook: true }, // prettier-ignore
  { name: "old (unmigrated) board runs", dir: OLD, project: OLD, cmd: ADD, agent: "worker", want: "allow", hook: true }, // prettier-ignore
  { name: "main under push-to-main, one issue at Build: runs", dir: M, project: M, cmd: ADD, agent: "worker", want: "allow", hook: true }, // prettier-ignore
  { name: "main under push-to-main, two issues at Build: asks", dir: M2, project: M2, cmd: ADD, agent: "main", want: "ask", hook: true }, // prettier-ignore
  // Slice 4: the owner's yes or no.
  { name: "unnamed package: the main session is asked with the command, why and the External line", dir: WT179, project: P, cmd: "npm i -D -E right-pad@1.0.0", agent: "main", want: "ask", hook: true, says: SHOWN }, // prettier-ignore
  { name: "owner's Yes for this command and folder runs for a worker", dir: P, project: P, cmd: YES_CMD, agent: "worker", want: "allow", hook: true }, // prettier-ignore
  { name: "owner's Yes for this command and folder runs for the main session", dir: P, project: P, cmd: YES_CMD, agent: "main", want: "allow" }, // prettier-ignore
  { name: "owner's Yes at Fix runs", dir: P, project: P, cmd: FIX_YES_CMD, agent: "worker", want: "allow", hook: true }, // prettier-ignore
  { name: "owner's Yes for another command is still refused", dir: P, project: P, cmd: YES_CMD.replace("1.0.0", "1.0.1"), agent: "worker", want: "deny", hook: true }, // prettier-ignore
  { name: "owner's Yes for another folder is still refused", dir: WT179, project: P, cmd: YES_CMD, agent: "worker", want: "deny", hook: true, hookOnly: true }, // prettier-ignore
  { name: "owner's No refuses a worker, no new card", dir: P, project: P, cmd: NO_CMD, agent: "worker", want: "deny", hook: true, says: SAID_NO }, // prettier-ignore
  { name: "owner's No refuses the main session", dir: P, project: P, cmd: NO_CMD, agent: "main", want: "deny", says: SAID_NO }, // prettier-ignore
  { name: "owner's No wins over a Design match", dir: P, project: P, cmd: NO_DESIGNED_CMD, agent: "worker", want: "deny", hook: true, says: SAID_NO }, // prettier-ignore
];

/** The command as the hub runs it for a case: it has no Bash cwd, so a folder other than the
 * project is named by `cd`. @param {PackageCase} c */
export const hubCommand = (c) =>
  c.dir === c.project || c.cmd.startsWith("cd ") ? c.cmd : `cd ${c.dir} && ${c.cmd}`;
