// branch-doctrine.js (#125): branch creation follows the way's `branches` property, not its name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { projectSettingsFile } from "./project-paths.js";
import { branchCreationRoutine, readBranchModel } from "./branch-doctrine.js";

test("branchCreationRoutine: false for push-to-main, true for both pull-request ways, false for null", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-bdoc-")));
  try {
    mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
    /** @param {Record<string, unknown>} block */
    const routine = (block) => {
      writeFileSync(projectSettingsFile(dir), JSON.stringify({ waysOfWorking: block }));
      return branchCreationRoutine(readBranchModel(dir));
    };
    const base = { main: "main", goLive: "none" };
    assert.equal(routine({ ...base, way: "push-to-main" }), false);
    assert.equal(routine({ ...base, way: "pr-into-main" }), true);
    assert.equal(routine({ ...base, way: "pr-into-develop", develop: "develop" }), true);
    assert.equal(branchCreationRoutine(null), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readBranchModel: worktrees comes from the same block, worktree false turns it off", () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-bdoc-wt-")));
  try {
    mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
    /** @param {Record<string, unknown>} block */
    const worktrees = (block) => {
      writeFileSync(projectSettingsFile(dir), JSON.stringify({ waysOfWorking: block }));
      return readBranchModel(dir)?.worktrees;
    };
    const base = { main: "main", goLive: "none" };
    assert.equal(worktrees({ ...base, way: "pr-into-main", worktree: false }), false);
    assert.equal(worktrees({ ...base, way: "pr-into-main" }), true);
    assert.equal(worktrees({ ...base, way: "push-to-main" }), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
