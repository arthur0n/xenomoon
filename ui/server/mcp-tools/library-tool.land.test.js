// The library tool's `land` (#76): the action end to end over stubbed deps, and its refusals.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeLibraryTool } from "./library-tool.js";

/** @typedef {import("../../lib/types.js").FlowState} FlowState */
const KEEP = [{ sentence: "Records are one file each", why: "A diff names it.", audience: "client" }]; // prettier-ignore
const TASKS = [{ id: "t1", kind: "flow", status: "in_progress", title: "#7 · Build", flow: { issue: "7", at: "build", triage: 0, fix: 0, design: { keep: KEEP } } }]; // prettier-ignore

/** @param {Record<string, unknown>} [over] */
function rig(over = {}) {
  const changeDir = mkdtempSync(path.join(tmpdir(), "library-land-"));
  /** @type {string[]} */
  const refreshed = [];
  const t = makeLibraryTool(/** @type {any} */ ({
    projectDir: changeDir,
    changeDirFor: (/** @type {number} */ n) => (n === 7 ? changeDir : null),
    readTasks: () => TASKS,
    writeFlow: (/** @type {string} */ _i, /** @type {(f: FlowState) => { state?: FlowState, error?: string }} */ fn) => {
      const r = fn(/** @type {FlowState} */ (TASKS[0]?.flow));
      if (r.state) Object.assign(/** @type {any} */ (TASKS[0]).flow, r.state);
      return r.state ? { state: r.state } : { error: r.error };
    },
    refreshGraph: (/** @type {string} */ dir) => (refreshed.push(dir), "graph: refreshed"),
    ...over,
  })); // prettier-ignore
  /** @param {Record<string, unknown>} input */
  const call = async (input) =>
    /** @type {{ content: { text: string }[], isError?: boolean }} */ (await t.handler(/** @type {any} */ (input), {})); // prettier-ignore
  return { changeDir, refreshed, call };
}

test("land writes the stored client record into the change folder and refreshes its graph once", async () => {
  const { changeDir, refreshed, call } = rig();
  const r = await call({ action: "land", issue: 7 });
  assert.equal(r.isError, undefined, r.content[0]?.text);
  assert.match(String(r.content[0]?.text), /written: decisions\/7-records-are-one-file-each\ngraph: refreshed$/); // prettier-ignore
  assert.ok(readdirSync(path.join(changeDir, "docs", "library", "decisions")).includes("7-records-are-one-file-each.md")); // prettier-ignore
  const again = await call({ action: "land", issue: 7 });
  assert.doesNotMatch(String(again.content[0]?.text), /graph/);
  assert.deepEqual(refreshed, [changeDir]);
});

test("land without an issue, or with no change folder, is refused", async () => {
  const { call } = rig({ changeDirFor: () => null });
  const none = await call({ action: "land" });
  assert.equal(none.isError, true);
  assert.match(String(none.content[0]?.text), /^library refused: `land` needs `issue`/);
  const noDir = await call({ action: "land", issue: 7 });
  assert.equal(noDir.isError, true);
  assert.match(String(noDir.content[0]?.text), /`issuekit worktree 7`/);
});

test("land in a project without worktrees whose repo folder is off the issue's work says to switch it", async () => {
  const projectDir = mkdtempSync(path.join(tmpdir(), "library-land-ways-"));
  mkdirSync(path.join(projectDir, ".xenomoon"));
  execFileSync("git", ["-C", projectDir, "init", "-q", "-b", "other"]);
  writeFileSync(path.join(projectDir, ".xenomoon", "settings.json"), JSON.stringify({ waysOfWorking: { way: "push-to-main", main: "main", goLive: "none" } })); // prettier-ignore
  const { call } = rig({ projectDir, changeDirFor: () => null });
  const r = await call({ action: "land", issue: 7 });
  assert.equal(r.isError, true);
  assert.match(String(r.content[0]?.text), /builds without worktrees.*is on other, not main: switch the repo's folder to main, then land again; nothing written$/); // prettier-ignore
});
