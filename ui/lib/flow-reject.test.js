// plugin/hooks/flow-reject.mjs (#110): a refused commit moves the issue's open flow task to Fix,
// once per fingerprint. The function is called directly; the process runs once (CLI test).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { flowLine, setFlow } from "../server/features/tasks/flow-task.js";
import { parseJSON } from "./json.js";

const HOOK = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "plugin",
  "hooks",
  "flow-reject.mjs",
);
// A computed specifier, not a static import: tsc would follow a static one into plugin/hooks.
/** @typedef {import("./types.js").Task} Task */
/** @typedef {{ line: string, written: boolean }} Rejected */
/** @type {unknown} */
const loaded = await import(pathToFileURL(HOOK).href);
const { flowReject } =
  /** @type {{ flowReject: (dir: string, issue: string | number, fp: string, now: string) => Promise<Rejected> }} */ (
    loaded
  );

const NOW = "2026-11-28T10:00:00.000Z";
const FP1 = "a".repeat(40);
const FP2 = "b".repeat(40);
const roots = /** @type {string[]} */ ([]);

after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** A temp project folder; `tasks` (a list, or a raw string) is written when given.
 * @param {Task[] | string} [tasks] */
function project(tasks) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "flow-reject-"));
  roots.push(dir);
  mkdirSync(path.join(dir, ".xenomoon"));
  const file = path.join(dir, ".xenomoon", "tasks.json");
  if (tasks !== undefined)
    writeFileSync(file, typeof tasks === "string" ? tasks : JSON.stringify(tasks, null, 2) + "\n");
  return { dir, file };
}

/** A task list built with the framework's own setFlow: the issue placed at `at`, then each move.
 * @param {string} at @param {string[]} [moves] */
function flowList(at, moves = []) {
  let list = /** @type {Task[]} */ ([]);
  for (const to of [at, ...moves]) {
    const res = setFlow(list, { issue: 84, to }, NOW);
    assert.equal(res.list === list, false, res.error);
    list = res.list;
  }
  return list;
}

/** @param {string} file @returns {Task} */
const readTask = (file) => {
  const list = /** @type {Task[]} */ (parseJSON(readFileSync(file, "utf8")));
  assert.equal(list.length, 1);
  return /** @type {Task} */ (list[0]);
};

test("a flow task at commit and a new fingerprint moves to fix, counts nothing (#217), stores the fingerprint", async () => {
  const { dir, file } = project(flowList("commit"));
  const res = await flowReject(dir, 84, FP1, NOW);
  assert.equal(res.written, true);
  const t = readTask(file);
  assert.equal(t.flow?.at, "fix");
  assert.equal(t.flow?.fix, 0);
  assert.equal(t.flow?.rejected, FP1);
  assert.match(t.title, /Fix/);
  assert.match(t.title, /fix 0\/3/);
  assert.match(res.line, /#84/);
});

test("with the sync hold file in the owner project the refused commit moves nothing; the line says why", async () => {
  const { dir, file } = project(flowList("commit"));
  writeFileSync(path.join(dir, ".xenomoon", "sync-hold.json"), JSON.stringify({ entries: [] }));
  const before = readFileSync(file);
  const res = await flowReject(dir, 84, FP1, NOW);
  assert.equal(res.written, false);
  assert.match(res.line, /sync hold/);
  assert.deepEqual(readFileSync(file), before);
  assert.equal(readTask(file).flow?.at, "commit");
  // Pair: the same project once the hold is cleared moves to Fix as today.
  rmSync(path.join(dir, ".xenomoon", "sync-hold.json"));
  assert.equal((await flowReject(dir, 84, FP1, NOW)).written, true);
  assert.equal(readTask(file).flow?.at, "fix");
});

test("at Fix with the sync hold the fingerprint is not saved: the move path's refusal, tasks.json unchanged", async () => {
  const moving = project(flowList("commit"));
  const atFix = project(flowList("fix"));
  for (const p of [moving, atFix])
    writeFileSync(path.join(p.dir, ".xenomoon", "sync-hold.json"), JSON.stringify({ entries: [] }));
  const before = readFileSync(atFix.file);
  const res = await flowReject(atFix.dir, 84, FP1, NOW);
  assert.equal(res.written, false);
  assert.deepEqual(readFileSync(atFix.file), before);
  const moveLine = (await flowReject(moving.dir, 84, FP1, NOW)).line;
  assert.equal(res.line, moveLine.replaceAll(moving.dir, atFix.dir));
  assert.match(res.line, /sync hold/);
});

test("the same fingerprint again writes nothing and does not count again", async () => {
  const { dir, file } = project(flowList("commit"));
  await flowReject(dir, 84, FP1, NOW);
  const before = readFileSync(file);
  const res = await flowReject(dir, 84, FP1, NOW);
  assert.equal(res.written, false);
  assert.deepEqual(readFileSync(file), before);
  assert.equal(readTask(file).flow?.fix, 0);
});

test("a different fingerprint is another refused commit: back to Fix, still not counted", async () => {
  // fix -> commit again, as the flow would after the first fix round.
  const { dir, file } = project(flowList("commit"));
  await flowReject(dir, 84, FP1, NOW);
  const list = /** @type {Task[]} */ (parseJSON(readFileSync(file, "utf8")));
  const back = setFlow(list, { issue: 84, to: "commit" }, NOW).list;
  writeFileSync(file, JSON.stringify(back, null, 2) + "\n");
  const res = await flowReject(dir, 84, FP2, NOW);
  assert.equal(res.written, true);
  const t = readTask(file);
  assert.equal(t.flow?.at, "fix");
  assert.equal(t.flow?.fix, 0);
  assert.equal(t.flow?.rejected, FP2);
});

test("at Fix a new fingerprint is only saved: no move, no count (#217)", async () => {
  const { dir, file } = project(flowList("fix", ["fix"]));
  const before = readTask(file);
  assert.deepEqual([before.flow?.at, before.flow?.fix], ["fix", 2]);
  const res = await flowReject(dir, 84, FP1, NOW);
  assert.equal(res.written, true);
  const t = readTask(file);
  assert.deepEqual(t, { ...before, flow: { ...before.flow, rejected: FP1 } });
  assert.equal(res.line, flowLine(/** @type {import("./types.js").FlowState} */ (t.flow), false, false)); // prettier-ignore
});

test("at the used fix count a refused commit still moves to Fix: no wait, count unchanged (#217)", async () => {
  // placed at fix (round 1), two more rounds, then commit: fix is 3/3.
  const { dir, file } = project(flowList("fix", ["fix", "fix", "commit"]));
  assert.equal(readTask(file).flow?.fix, 3);
  const res = await flowReject(dir, 84, FP1, NOW);
  assert.equal(res.written, true);
  const t = readTask(file);
  assert.deepEqual([t.flow?.at, t.flow?.from, t.flow?.wait], ["fix", undefined, undefined]);
  assert.equal(t.flow?.rejected, FP1);
  assert.equal(t.flow?.fix, 3);
  assert.match(res.line, /^#84 is at Fix /);
});

test("a task already waiting for the owner is left as it is", async () => {
  const { dir, file } = project(flowList("commit", ["waiting-owner"]));
  const before = readFileSync(file);
  const res = await flowReject(dir, 84, FP1, NOW);
  assert.equal(res.written, false);
  assert.deepEqual(readFileSync(file), before);
  assert.match(res.line, /Waiting/i);
});

test("a task waiting for the owner that would return to fix is not moved either", async () => {
  // Waiting from Fix may go back to Fix: only the waiting guard keeps the owner's hold.
  const { dir, file } = project(flowList("fix", ["waiting-owner"]));
  assert.equal(readTask(file).flow?.from, "fix");
  const before = readFileSync(file);
  const res = await flowReject(dir, 84, FP1, NOW);
  assert.equal(res.written, false);
  assert.deepEqual(readFileSync(file), before);
});

test("nothing is written without an open flow task, with no move to fix, or with no tasks file", async () => {
  const other = project(flowList("commit"));
  const otherBytes = readFileSync(other.file);
  const noTask = await flowReject(other.dir, 99, FP1, NOW);
  assert.equal(noTask.written, false);
  assert.match(noTask.line, /no open flow task/);
  assert.deepEqual(readFileSync(other.file), otherBytes);

  const design = project(flowList("design"));
  const designBytes = readFileSync(design.file);
  const noMove = await flowReject(design.dir, 84, FP1, NOW);
  assert.equal(noMove.written, false);
  assert.ok(noMove.line.length > 0);
  assert.deepEqual(readFileSync(design.file), designBytes);

  const none = project();
  const noFile = await flowReject(none.dir, 84, FP1, NOW);
  assert.equal(noFile.written, false);
  assert.match(noFile.line, /no tasks file/);
  assert.equal(existsSync(none.file), false);
});

test("#265: a number two open flows share moves nothing; the line gives the resolver's reason", async () => {
  const [t] = flowList("commit");
  const keyed = ["x#84", "y#84"].map((issue) => ({ ...t, id: issue, flow: { ...t?.flow, issue } }));
  const { dir, file } = project(/** @type {Task[]} */ (keyed));
  const bytes = readFileSync(file);
  const res = await flowReject(dir, 84, FP1, NOW);
  assert.equal(res.written, false);
  assert.match(res.line, /nothing was moved: issue #84 names 2 open flows \(x#84, y#84\)/);
  assert.deepEqual(readFileSync(file), bytes);
});

// #140: the line the hook prints follows the project's github.noAgentPush.
const OWNER_SENTENCE = /Publishing is the owner's in this project/;
const PUBLISH_MOVE = /→ Publish[,;.]/;
/** The project's settings file. @param {string} dir @param {unknown} [noAgentPush] undefined → no github block */
function settings(dir, noAgentPush) {
  const github = { user: "octo-cat", commitEmail: "dev@example.invalid", noAgentPush };
  const body = noAgentPush === undefined ? {} : { github };
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify(body));
}
/** The two boards whose line is a flowLine: at Commit already refused for FP1, and at Ready, not
 * published (built with the flag on). */
function lineBoards() {
  const commit = flowList("commit").map((t) =>
    t.flow ? { ...t, flow: { ...t.flow, rejected: FP1 } } : t,
  );
  let ready = flowList("commit");
  ready = setFlow(ready, { issue: 84, to: "publish" }, NOW, { noAgentPush: true }).list;
  assert.equal(ready[0]?.flow?.at, "ready-not-published");
  return [commit, ready];
}

test("noAgentPush on: at Commit (same fingerprint) and at Ready, not published, no Publish move, the owner sentence", async () => {
  for (const list of lineBoards()) {
    const { dir, file } = project(list);
    settings(dir, true);
    const before = readFileSync(file);
    const res = await flowReject(dir, 84, FP1, NOW);
    assert.equal(res.written, false);
    assert.deepEqual(readFileSync(file), before);
    assert.match(res.line, OWNER_SENTENCE);
    assert.doesNotMatch(res.line, PUBLISH_MOVE);
  }
});

test("noAgentPush off or no github block: the line of today, byte for byte", async () => {
  for (const flag of [false, undefined]) {
    for (const list of lineBoards()) {
      const { dir } = project(list);
      settings(dir, flag);
      const res = await flowReject(dir, 84, FP1, NOW);
      const state = list[0]?.flow;
      assert.ok(state);
      assert.equal(res.line, flowLine(state, false, false));
    }
  }
  const commitState = lineBoards()[0]?.[0]?.flow;
  assert.ok(commitState);
  assert.match(flowLine(commitState, false, false), PUBLISH_MOVE);
});

test("a broken github block moves nothing and says the settings cannot be read", async () => {
  const { dir, file } = project(flowList("commit"));
  settings(dir, "yes");
  const before = readFileSync(file);
  const res = await flowReject(dir, 84, FP1, NOW);
  assert.equal(res.written, false);
  assert.deepEqual(readFileSync(file), before);
  assert.match(
    res.line,
    /^flow-reject: nothing was moved: the project settings cannot be read: .*noAgentPush/,
  );
});

test("a corrupt tasks file is not touched and does not throw", async () => {
  for (const text of ["{ not json", '{"a":1}\n']) {
    const { dir, file } = project(text);
    const res = await flowReject(dir, 84, FP1, NOW);
    assert.equal(res.written, false);
    assert.match(res.line, /not a JSON list/);
    assert.equal(readFileSync(file, "utf8"), text);
  }
});

test("CLI: from a sub-folder it finds the project and prints one line, exit 0; bad arguments too", () => {
  const { dir, file } = project(flowList("commit"));
  assert.equal(spawnSync("git", ["init", "-q", dir]).status, 0);
  const sub = path.join(dir, "src", "deep");
  mkdirSync(sub, { recursive: true });
  const ok = spawnSync(process.execPath, [HOOK, sub, "84", FP1], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout.split("\n").filter(Boolean).length, 1);
  assert.ok(ok.stdout.endsWith("\n"));
  assert.equal(readTask(file).flow?.rejected, FP1);

  const bad = spawnSync(process.execPath, [HOOK, "only-one-arg"], { encoding: "utf8" });
  assert.equal(bad.status, 0, bad.stderr);
  assert.equal(bad.stdout.split("\n").filter(Boolean).length, 1);
  assert.match(bad.stdout, /usage/);
});

test("regression guard: a nested independent repo as <repo dir> moves nothing in the parent project", () => {
  const { dir, file } = project(flowList("commit"));
  assert.equal(spawnSync("git", ["init", "-q", dir]).status, 0);
  const nested = path.join(dir, "vendor", "inner");
  mkdirSync(nested, { recursive: true });
  assert.equal(spawnSync("git", ["init", "-q", nested]).status, 0);
  const bytes = readFileSync(file);
  const r = spawnSync(process.execPath, [HOOK, nested, "84", FP1], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /nothing was moved/);
  assert.match(r.stdout, /not the project's repo/);
  assert.deepEqual(readFileSync(file), bytes);
});

test("a child repo of a workspace moves the task on the workspace root's board (#124)", async () => {
  const { dir: root, file } = project(flowList("commit"));
  const manifest = {
    version: 1,
    repos: [{ name: "acme-api", path: "acme-api", remote: "git@x:a/acme-api.git" }],
  };
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify(manifest));
  const child = path.join(root, "acme-api");
  mkdirSync(path.join(child, ".xenomoon"), { recursive: true });
  const res = await flowReject(child, 84, FP1, NOW);
  assert.equal(res.written, true, res.line);
  assert.equal(readTask(file).flow?.rejected, FP1);
  assert.equal(existsSync(path.join(child, ".xenomoon", "tasks.json")), false);
});

test("a child repo's refused commit moves nothing while the workspace root holds the sync hold", async () => {
  const { dir: root, file } = project(flowList("commit"));
  const manifest = {
    version: 1,
    repos: [{ name: "acme-api", path: "acme-api", remote: "git@x:a/acme-api.git" }],
  };
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify(manifest));
  writeFileSync(path.join(root, ".xenomoon", "sync-hold.json"), JSON.stringify({ entries: [] }));
  const child = path.join(root, "acme-api");
  mkdirSync(path.join(child, ".xenomoon"), { recursive: true });
  const res = await flowReject(child, 84, FP1, NOW);
  assert.equal(res.written, false);
  assert.match(res.line, /sync hold/);
  assert.equal(readTask(file).flow?.at, "commit");
});

/** Runs git in `cwd` with no inherited GIT_* variables; asserts success.
 * @param {string} cwd @param {string[]} args */
function git(cwd, args) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  const id = ["-c", "user.name=t", "-c", "user.email=t@t"];
  const r = spawnSync("git", [...id, ...args], { cwd, env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
}

/** A repo at `dir` with one empty commit, and a worktree of it in a new temp folder outside.
 * @param {string} dir @returns {string} the worktree folder */
function worktreeOf(dir) {
  git(dir, ["init", "-q"]);
  git(dir, ["commit", "-q", "--allow-empty", "-m", "init"]);
  const out = mkdtempSync(path.join(os.tmpdir(), "flow-reject-wt-"));
  roots.push(out);
  const wt = path.join(out, "wt");
  git(dir, ["worktree", "add", "-q", "--detach", wt]);
  return wt;
}

test("CLI: a worktree of the project's repo, outside the project, moves the task (#103)", () => {
  const { dir, file } = project(flowList("commit"));
  const sub = path.join(worktreeOf(dir), "src");
  mkdirSync(sub);
  const r = spawnSync(process.execPath, [HOOK, sub, "84", FP1], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /nothing was moved/);
  assert.equal(readTask(file).flow?.rejected, FP1);
});

test("CLI: a worktree of an independent repo nested in the project moves nothing (#103)", () => {
  const { dir, file } = project(flowList("commit"));
  git(dir, ["init", "-q"]);
  const nested = path.join(dir, "vendor", "inner");
  mkdirSync(nested, { recursive: true });
  const wt = worktreeOf(nested);
  const bytes = readFileSync(file);
  const r = spawnSync(process.execPath, [HOOK, wt, "84", FP1], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /not the project's repo/);
  assert.deepEqual(readFileSync(file), bytes);
});

test("CLI: with GIT_DIR set to the project's .git, a nested independent repo still moves nothing (#103)", () => {
  const { dir, file } = project(flowList("commit"));
  git(dir, ["init", "-q"]);
  const nested = path.join(dir, "vendor", "inner");
  mkdirSync(nested, { recursive: true });
  git(nested, ["init", "-q"]);
  const bytes = readFileSync(file);
  const env = { ...process.env, GIT_DIR: path.join(dir, ".git") };
  const r = spawnSync(process.execPath, [HOOK, nested, "84", FP1], { encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /not the project's repo/);
  assert.deepEqual(readFileSync(file), bytes);
});
