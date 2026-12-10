// A question that names no issue (#112 decision 1): with exactly one open flow issue it is judged
// as that issue; with two or more it must name its issue; with none it passes; a setup preset
// passes as before. "Open flow issue" is isOpenFlow + flowIssueOf (flow-task.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FLOW_VERSION, openFlowIssues, questionGate } from "./flow-task.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/** A flow task of `issue` at `at`. @param {string} id @param {string} issue @param {string} at
 * @param {Partial<Task>} [over] @returns {Task} */
const flow = (id, issue, at, over = {}) => ({
  id,
  title: `#${issue} · ${at}`,
  owner: "agent",
  status: "pending",
  kind: "flow",
  created: "2026-12-09T00:00:00.000Z",
  flow: { issue, at, triage: 0, fix: 0, placed: at, v: FLOW_VERSION },
  ...over,
});

test("one open flow issue at an owner stop: a question with no issue passes", () => {
  assert.deepEqual(questionGate([flow("t1", "84", "design")], undefined), { ok: true });
});

test("two open flow issues: a question with no issue is refused and must name its issue", () => {
  const list = [flow("t1", "84", "design"), flow("t2", "85", "build")];
  const r = questionGate(list, undefined);
  assert.equal(r.ok, false);
  assert.ok(!r.ok);
  assert.equal(r.at, undefined);
  assert.equal(
    r.message,
    "question refused: the question names no issue and 2 issues are open in the flow (#84, #85). Ask again with the issue it is about (issue: <N>).",
  );
});

test("no open flow issue (none, or only closed ones): a question with no issue passes", () => {
  assert.deepEqual(questionGate([], undefined), { ok: true });
  const closed = [flow("t1", "84", "build", { status: "done" })];
  assert.deepEqual(questionGate(closed, ""), { ok: true });
  assert.deepEqual(openFlowIssues(closed), []);
});

test("a setup preset with no issue passes while one issue is mid-work; any other preset is judged", () => {
  const list = [flow("t1", "84", "build")];
  for (const preset of ["develop", "branches", "worktree", "default-stop", "go-live"])
    assert.deepEqual(questionGate(list, undefined, { preset }), { ok: true }, preset);
  const r = questionGate(list, undefined, { preset: "way" });
  assert.equal(r.ok, false);
});

test("openFlowIssues counts each open issue once, a title-only flow task included", () => {
  const legacy = flow("t3", "86", "build", { title: "#86 · Build" });
  delete legacy.flow;
  const list = [flow("t1", "84", "build"), flow("t2", "84", "build"), legacy];
  assert.deepEqual(openFlowIssues(list), ["84", "86"]);
});
