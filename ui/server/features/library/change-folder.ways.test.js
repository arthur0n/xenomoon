// changeFolder (#76) under a way of working without worktrees: the repo's own folder when it is on
// the issue's work, else null with why. Real git repos in temp folders, no commit (unborn HEAD).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { changeDirFor, changeFolder } from "./change-folder.js";

/** A project repo with the way `ways`, its `.issuekit.json` prefix `change`, HEAD on `branch`.
 * @param {Record<string, unknown>} ways @param {string} branch */
function project(ways, branch) {
  const dir = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), "change-ways-"))), "proj");
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  execFileSync("git", ["-C", dir, "init", "-q", "-b", branch]);
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ waysOfWorking: ways })); // prettier-ignore
  writeFileSync(path.join(dir, ".issuekit.json"), JSON.stringify({ branchPrefix: "change" }));
  return dir;
}
const PR = { way: "pr-into-main", main: "main", goLive: "none", worktree: false };
const PUSH = { way: "push-to-main", main: "main", goLive: "none" };

void test("changeFolder: a pull-request way without worktrees answers the repo's folder on the issue's branch", () => {
  const dir = project(PR, "change/7-records");
  assert.equal(changeDirFor(dir, 7), dir);
  assert.equal(changeDirFor(dir, 70), null);
  const other = changeFolder(project(PR, "main"), 7);
  assert.equal(other.dir, null);
  assert.match(other.why, /builds without worktrees.*is on main, not issue 7's branch \(change\/7-…\): switch the repo's folder to issue 7's branch/); // prettier-ignore
});

void test("changeFolder: push-to-main answers the repo's folder on main only", () => {
  const dir = project(PUSH, "main");
  assert.equal(changeDirFor(dir, 7), dir);
  const off = changeFolder(project(PUSH, "change/7-x"), 7);
  assert.equal(off.dir, null);
  assert.match(off.why, /is on change\/7-x, not main: switch the repo's folder to main, then land again/); // prettier-ignore
});

void test("changeFolder: a worktree way without the worktree is null and names the worktree command", () => {
  const dir = project({ way: "pr-into-main", main: "main", goLive: "none" }, "change/7-records");
  assert.deepEqual(changeFolder(dir, 7), {
    dir: null,
    why: "issue 7 has no worktree: make it with `issuekit worktree 7`, then land again",
  });
});
