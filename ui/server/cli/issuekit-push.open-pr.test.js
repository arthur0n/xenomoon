// #265 slice 3: push-check's own base for an issue branch with no open pull request: a keyed branch
// (`fix/x-1-…`) is an issue branch when the repo is the project's; a bare one is, as before.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setBranchKeysForTests } from "../../lib/branch-issue.js";
import { issueBranchBase, rangeBase } from "./issuekit-push.open-pr.js";

/** @type {import("./issuekit-push.open-pr.js").OpenPr} */
const NONE = { state: "none" };
/** @type {import("./issuekit-push.open-pr.js").Doctrine} */
const DEV = { model: "pr-into-develop", dev: "develop", prod: "main", worktrees: true };
beforeEach(() => {
  setBranchKeysForTests(true);
});
afterEach(() => {
  setBranchKeysForTests(undefined);
});

test("keys off: a keyed-looking branch is no issue branch, whatever the repo names", () => {
  setBranchKeysForTests(false);
  assert.equal(issueBranchBase(NONE, "fix/x-1-thing", DEV, ["x", "y"]), undefined);
  assert.equal(issueBranchBase(NONE, "fix/12-2-thing", DEV, ["12", "y"]), "develop");
});

test("a keyed branch with the project's repo names gets the dev base", () => {
  assert.equal(issueBranchBase(NONE, "fix/x-1-thing", DEV, ["x", "y", "z"]), "develop");
  assert.deepEqual(rangeBase(undefined, NONE, "fix/z-4-a", DEV, ["x", "y", "z"]), { base: "develop", own: "develop" }); // prettier-ignore
});

test("without the repo names a keyed branch is no issue branch; a bare one is, as before", () => {
  assert.equal(issueBranchBase(NONE, "fix/x-1-thing", DEV), undefined);
  assert.equal(issueBranchBase(NONE, "fix/x-1-thing", DEV, ["y"]), undefined);
  assert.equal(issueBranchBase(NONE, "fix/1-thing", DEV, ["x"]), "develop");
  assert.equal(issueBranchBase(NONE, "fix/1-thing", DEV), "develop");
});
