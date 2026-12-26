// #265 slice 3: the commit message of a keyed issue cites `(x#1)`, its split commits too; a bare key
// keeps `(#1)`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { commitMessage, gatePayload, withSubjectIssue } from "./issuekit-commit.js";
import { commitPlan, summaryOf } from "./issuekit-commit.split.js";

test("a keyed issue: the subject gets (x#1), and keeps one it has", () => {
  assert.equal(commitMessage("fix: the thing", "x#1"), "fix: the thing (x#1)");
  assert.equal(commitMessage("fix: the thing (x#1)", "x#1"), "fix: the thing (x#1)");
  assert.equal(withSubjectIssue("fix: a\n\nbody (#1)", "x#1"), "fix: a (x#1)\n\nbody (#1)");
});

test("a keyed issue: a subject citing another issue is refused", () => {
  assert.throws(
    () => commitMessage("fix: a (y#1)", "x#1"),
    /cites \(y#1\) but you asked to commit x#1/,
  );
  assert.throws(
    () => commitMessage("fix: a (#1)", "x#1"),
    /cites \(#1\) but you asked to commit x#1/,
  );
});

test("a bare key: (#1) as today, and a (y#1) in the subject is no citation", () => {
  assert.equal(commitMessage("fix: the thing", "1"), "fix: the thing (#1)");
  assert.equal(commitMessage("fix: the thing (y#1)", "1"), "fix: the thing (y#1) (#1)");
});

test("the gate is sent a repo key as its text, a number as a number", () => {
  assert.equal(gatePayload("c", "x#1", "/r").xenomoon_issue, "x#1");
  assert.equal(gatePayload("c", "12", "/r").xenomoon_issue, 12);
});

test("the split commits of a keyed issue cite (x#1)", () => {
  assert.equal(summaryOf("fix: the thing (x#1)", "x#1"), "the thing");
  const steps = commitPlan(["a.js", "a.test.js", "README.md"], "fix: the thing (x#1)", "x#1");
  assert.deepEqual(
    steps.map((s) => s.message),
    ["fix: the thing (x#1)", "test: the thing (x#1)", "docs: the thing (x#1)"],
  );
  assert.equal(commitPlan(["a.js", "a.test.js"], "fix: b (#2)", "2")[1]?.message, "test: b (#2)");
});
