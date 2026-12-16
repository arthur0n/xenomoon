// board-read (#179): the board read from a folder (plain checkout, old child board, workspace root)
// and the gates' "issue at Build with an approved Design". Temp folders only, no git.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { approvedBuildFlow, approvedBuildFlows, readProjectBoard } from "./board-read.js";

const ROOT = realpathSync(mkdtempSync(path.join(tmpdir(), "board-read-")));
test.after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

let n = 0;
/** A fresh folder under ROOT. @returns {string} */
const fresh = () => {
  const dir = path.join(ROOT, `p${++n}`);
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  return dir;
};
/** @param {string} dir @param {unknown} tasks */
const writeBoard = (dir, tasks) => {
  writeFileSync(path.join(dir, ".xenomoon", "tasks.json"), JSON.stringify(tasks));
};
/** A workspace root with one child `api`. @returns {{ ws: string, child: string }} */
const workspace = () => {
  const ws = fresh();
  const child = path.join(ws, "api");
  mkdirSync(path.join(child, ".xenomoon"), { recursive: true });
  const repos = [{ name: "api", path: "api", remote: "git@github.com:o/api.git" }];
  writeFileSync(
    path.join(ws, ".xenomoon", "workspace.json"),
    JSON.stringify({ version: 1, repos }),
  );
  return { ws, child };
};

const EXTERNAL = "package: add dev x@1.0.0";
/** A flow task of issue `issue`. @param {string} issue @param {Record<string, unknown>} [over] @param {Record<string, unknown>} [flow] */
const flowTask = (issue, over = {}, flow = {}) => ({
  id: `f${issue}`,
  title: `#${issue} · Build`,
  kind: "flow",
  status: "in_progress",
  flow: {
    issue,
    at: "build",
    triage: 0,
    fix: 0,
    design: { lines: { external: EXTERNAL }, slices: [], approvedAt: "2026-12-16T00:00:00Z" },
    ...flow,
  },
  ...over,
});

test("readProjectBoard: a plain checkout's own board", () => {
  const dir = fresh();
  writeBoard(dir, [flowTask("7")]);
  assert.deepEqual(
    readProjectBoard(dir).map((t) => t.id),
    ["f7"],
  );
});

test("readProjectBoard: a workspace child reads the root board plus its old (unmigrated) board, and moves nothing", () => {
  const { ws, child } = workspace();
  writeBoard(ws, [flowTask("1")]);
  writeBoard(child, [flowTask("1", { title: "old copy" }), flowTask("2")]);
  const ids = readProjectBoard(child).map((t) => `${t.id}:${t.title}`);
  assert.deepEqual(ids, ["f1:#1 · Build", "f2:#2 · Build"]);
  assert.equal(existsSync(path.join(child, ".xenomoon", "tasks.json")), true);
  assert.equal(existsSync(path.join(child, ".xenomoon", "tasks.json.merged")), false);
});

test("readProjectBoard: from the workspace root, the root board", () => {
  const { ws } = workspace();
  writeBoard(ws, [flowTask("3")]);
  assert.deepEqual(
    readProjectBoard(ws).map((t) => t.id),
    ["f3"],
  );
});

test("approvedBuildFlow: an issue at Build with an approved Design, with its External line", () => {
  const dir = fresh();
  const yes = { command: "npm i x@2.0.0", cwd: dir };
  writeBoard(dir, [flowTask("08", {}, { issue: "8", packageYes: yes })]);
  const got = approvedBuildFlow(dir, "08");
  assert.equal(got?.issue, "8");
  assert.equal(got?.external, EXTERNAL);
  assert.deepEqual(got?.packageYes, yes);
  assert.equal(got && "packageNo" in got, false);
  assert.deepEqual(
    approvedBuildFlows(dir).map((f) => f.issue),
    ["8"],
  );
});

test("approvedBuildFlow: found through the old board of a workspace child", () => {
  const { ws, child } = workspace();
  writeBoard(ws, []);
  writeBoard(child, [flowTask("5")]);
  assert.equal(approvedBuildFlow(child, 5)?.external, EXTERNAL);
  assert.equal(approvedBuildFlow(ws, 5), null);
});

test("approvedBuildFlow: wrong step, not approved, closed flow, no board, unreadable board → none", () => {
  const dir = fresh();
  writeBoard(dir, [
    flowTask("1", {}, { at: "review" }),
    flowTask("2", {}, { design: { lines: { external: EXTERNAL }, slices: [] } }),
    flowTask("3", { status: "done" }),
    flowTask("4"),
  ]);
  for (const issue of ["1", "2", "3"]) assert.equal(approvedBuildFlow(dir, issue), null, issue);
  assert.deepEqual(
    approvedBuildFlows(dir).map((f) => f.issue),
    ["4"],
  );
  const none = path.join(ROOT, "no-board");
  assert.equal(approvedBuildFlow(none, "4"), null);
  assert.deepEqual(approvedBuildFlows(none), []);
  const bad = fresh();
  writeFileSync(path.join(bad, ".xenomoon", "tasks.json"), "{ not json");
  assert.equal(approvedBuildFlow(bad, "4"), null);
});

test("approvedBuildFlow: a broken workspace manifest is no approved Design, never a throw", () => {
  const dir = fresh();
  writeBoard(dir, [flowTask("4")]);
  writeFileSync(path.join(dir, ".xenomoon", "workspace.json"), "{ broken");
  assert.equal(approvedBuildFlow(dir, "4"), null);
  assert.deepEqual(approvedBuildFlows(dir), []);
});
