// #159: where the publish tool finds an issue's tree, over fake reads (no git): the sibling
// worktree when there is one; the main checkout for a way with no built-in worktrees.
import { test } from "node:test";
import assert from "node:assert/strict";
import { locateIssueTree } from "./publish-tool.ctx.js";

const MAIN = "/code/app";
const SIBLING = "/code/app-159";
const HEAD = "A".repeat(40);

/**
 * The reads of one project: its way of working, which folders exist, and the branch checked out
 * in each folder. @param {Record<string, unknown> | null} ways @param {Record<string, string>} branches
 */
function io(ways, branches) {
  /** @type {string[]} */ const asked = [];
  return {
    asked,
    readWays: () => /** @type {import("../../lib/ways-of-working.js").WaysOfWorking | null} */ (ways), // prettier-ignore
    mainOf: () => MAIN,
    exists: (/** @type {string} */ p) => p in branches,
    git: (/** @type {string[]} */ args, /** @type {string} */ cwd) => {
      asked.push(cwd);
      return args.includes("--abbrev-ref") ? (branches[cwd] ?? "") : HEAD;
    },
  };
}

const PR = { way: "pr-into-main", main: "main", goLive: "none" };

test("built in worktrees: the sibling worktree, its branch and head", () => {
  const r = io(PR, { [MAIN]: "main", [SIBLING]: "fix/159" });
  assert.deepEqual(locateIssueTree("159", "/p", r), { worktree: SIBLING, branch: "fix/159", head: HEAD.toLowerCase(), main: MAIN }); // prettier-ignore
  assert.deepEqual([...new Set(r.asked)], [SIBLING]);
});

test("built in worktrees, no sibling: refused, the main checkout is not used", () => {
  const r = io(PR, { [MAIN]: "fix/159" });
  assert.deepEqual(locateIssueTree("159", "/p", r), { error: `there is no worktree at ${SIBLING} (\`issuekit worktree 159\` makes it)`, main: MAIN }); // prettier-ignore
  assert.deepEqual(r.asked, []);
});

test("worktree: false: the main checkout and the branch checked out there", () => {
  const r = io({ ...PR, worktree: false }, { [MAIN]: "fix/159" });
  assert.deepEqual(locateIssueTree("159", "/p", r), { worktree: MAIN, branch: "fix/159", head: HEAD.toLowerCase(), main: MAIN }); // prettier-ignore
});

test("push-to-main: the main checkout on main", () => {
  const r = io({ way: "push-to-main", main: "main", goLive: "none" }, { [MAIN]: "main" });
  assert.deepEqual(locateIssueTree("159", "/p", r), { worktree: MAIN, branch: "main", head: HEAD.toLowerCase(), main: MAIN }); // prettier-ignore
});

test("worktree: false, the main checkout still on main or develop: refused", () => {
  const ways = { way: "pr-into-develop", main: "main", develop: "develop", goLive: "none", worktree: false }; // prettier-ignore
  for (const on of ["main", "develop"]) {
    const r = io(ways, { [MAIN]: on });
    assert.deepEqual(locateIssueTree("159", "/p", r), { error: `the main checkout ${MAIN} is on ${on}, not on the branch of #159`, main: MAIN }); // prettier-ignore
  }
});
