// #265 slice 3: the package gate reads a keyed branch (`fix/x-1-…`) as `x#1` with the project's repo
// names, and a bare branch as before (injected readers, no git).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setBranchKeysForTests } from "./branch-issue.js";
import { packageDecision, packageGate } from "./package-gate.js";

beforeEach(() => {
  setBranchKeysForTests(true);
});
afterEach(() => {
  setBranchKeysForTests(undefined);
});

const EXT = "package: add dev left-pad@1.3.0";
const ADD = "npm i -D -E left-pad@1.3.0";
/** @param {string} issue */
const build = (issue) => ({ task: /** @type {any} */ ({}), issue, external: EXT });

/** Readers: the folder is on `branch`; only `x#1` and `1` are at Build; the repos are `repos`.
 * @param {string} branch @param {string[]} repos
 * @returns {Partial<import("./package-gate.js").PackageReaders>} */
const readersOf = (branch, repos) => ({
  branch: () => branch,
  packageJson: () => ({}),
  inCheckout: () => () => true,
  approvedFlow: (_p, issue) => (issue === "x#1" || issue === "1" ? build(issue) : null),
  approvedFlows: () => [],
  stepFlow: () => null,
  stepFlows: () => [],
  pushToMain: () => null,
  repos: () => repos,
});
/** @param {string} branch @param {string[]} repos */
const gate = (branch, repos) =>
  packageGate(ADD, { installDir: "/p", projectDir: "/p", readers: readersOf(branch, repos) });

test("a keyed branch finds its keyed flow when the repo is the project's", () => {
  assert.deepEqual(gate("fix/x-1-thing", ["x", "y", "z"]), { allow: true });
});

test("a keyed branch with no repo names names no issue, as before", () => {
  const v = gate("fix/x-1-thing", []);
  assert.equal(v.allow, false);
  assert.match(v.allow ? "" : v.why, /is not named for an issue/);
});

test("a bare branch reads as before", () => {
  assert.deepEqual(gate("fix/1-thing", ["x", "y", "z"]), { allow: true });
  const v = gate("fix/2-thing", ["x"]);
  assert.match(v.allow ? "" : v.why, /^Issue #2 is not at Build/);
});

test("a keyed branch not at Build names its key; the worker's card call quotes it", () => {
  const v = gate("fix/y-1-thing", ["x", "y"]);
  assert.match(v.allow ? "" : v.why, /^Issue y#1 is not at Build/);
  const d = packageDecision(ADD, { installDir: "/p", projectDir: "/p", isSubagent: true, readers: readersOf("fix/y-1-thing", ["x", "y"]) }); // prettier-ignore
  assert.match(d.verdict === "allow" ? "" : d.message, /op: "flow", issue: "y#1", to:/);
  const bare = packageDecision(ADD, { installDir: "/p", projectDir: "/p", isSubagent: true, readers: readersOf("fix/2-thing", []) }); // prettier-ignore
  assert.match(bare.verdict === "allow" ? "" : bare.message, /op: "flow", issue: 2, to:/);
});
