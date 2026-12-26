// #265 slice 1: the flow path keeps an issue key it gets already resolved (`x#1`) as given, and
// op "flow"'s `waitsFor` is read on the board by resolveIssue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { waitIssueRefusal } from "./flow-task.js";
import { acceptRefusal } from "./tasks-store.wait.accept.js";
import { withPackageAsk } from "./tasks-store.wait.package.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/** An open flow task of issue key `issue` at `at`. @param {string} id @param {string} issue
 * @param {string} at @param {string} [from] @returns {Task} */
const flowTask = (id, issue, at, from) =>
  /** @type {Task} */ ({
    id,
    title: issue,
    owner: "agent",
    status: "in_progress",
    kind: "flow",
    flow: { issue, at, ...(from ? { from } : {}), triage: 0, fix: 0, prFix: 0, v: 2 },
  });

test("acceptRefusal keeps a resolved repo key and finds its open flow", () => {
  const list = [flowTask("t1", "x#1", "fix")];
  const op = { issue: "x#1", to: "waiting-owner", accept: true, why: "a known problem" };
  assert.equal(acceptRefusal(list, op), undefined);
});

test("withPackageAsk keeps a resolved repo key and writes the ask on its flow", () => {
  const list = [flowTask("t1", "x#1", "waiting-owner", "build")];
  const ask = { command: "npm i a", cwd: "/w", why: "w", external: "e" };
  const next = withPackageAsk(list, "x#1", ask);
  assert.deepEqual(next[0]?.flow?.packageAsk, ask);
});

test("waitsFor with a number two open flows share is refused, naming them", () => {
  const list = [flowTask("t1", "5", "build"), flowTask("t2", "x#3", "build"), flowTask("t3", "y#3", "build")]; // prettier-ignore
  const error = waitIssueRefusal(list, "5", { to: "waiting-issue", waitsFor: 3 });
  assert.match(
    String(error),
    /^op "flow" refused: "waitsFor" issue #3 names 2 open flows \(x#3, y#3\)/,
  );
});
