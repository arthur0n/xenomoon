// #265 slice 4: every tool reads an issue with the project's repo names (issue-ctx.js), so a repo
// key `x#1` of a multi-repo project is taken, never refused as "not a multi-repo project". The repo
// names come through the test override; repos x, y, z.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-issuectx-"));
const { resolveToolIssue, setToolIssueForTests } = await import("./issue-ctx.js");
const { refuseQuestion } = await import("./question-gate.js");
const { freeQuestionCard } = await import("./ask-tool.js");
const { FLOW_VERSION } = await import("../features/tasks/flow-task.js");

/** @typedef {import("../../lib/types.js").Task} Task */

/** A flow task of `issue` at `at`. @param {string} issue @param {string} at @returns {Task} */
const flow = (issue, at) => ({
  id: `f${issue}`,
  title: `${issue} · ${at}`,
  owner: "agent",
  status: "pending",
  kind: "flow",
  created: "2026-12-13T00:00:00.000Z",
  flow: { issue, at, triage: 0, fix: 0, placed: at, v: FLOW_VERSION },
});

/** @param {unknown} r */
const textOf = (r) => /** @type {{ content: { text: string }[] }} */ (r).content[0]?.text ?? "";

const XYZ = { repos: ["x", "y", "z"] };

test("resolveToolIssue: a repo key is read with the project's repos; without them it is refused", (t) => {
  t.after(() => {
    setToolIssueForTests(null);
  });
  const board = [flow("x#1", "build")];
  setToolIssueForTests(XYZ);
  const r = resolveToolIssue("x#1", board);
  assert.equal(r.ok && r.key, "x#1");
  assert.equal(r.ok && r.task?.id, "fx#1");
  setToolIssueForTests({ repos: [] });
  const off = resolveToolIssue("x#1", board);
  assert.equal(!off.ok && off.reason, "not-multi-repo");
});

test("the question gate reads x#1 with the project's repos: judged at its step, not refused as no multi-repo project", async (t) => {
  t.after(() => {
    setToolIssueForTests(null);
  });
  setToolIssueForTests(XYZ);
  const log = () => {};
  const q = { issue: "x#1", toolName: /** @type {const} */ ("mcp__ui__ask"), agent: "a", question: "Q?", log }; // prettier-ignore
  const r = await refuseQuestion(q, { readTasks: () => [flow("x#1", "build")], commentsGate: async () => ({ ok: true }) }); // prettier-ignore
  assert.match(textOf(r), /^question refused: x#1 /);
  assert.doesNotMatch(textOf(r), /not a multi-repo project/);
});

test("a free question that names x#1 is titled and stored as x#1", (t) => {
  t.after(() => {
    setToolIssueForTests(null);
  });
  setToolIssueForTests(XYZ);
  const card = freeQuestionCard({ question: "Which one?", recommendation: "a" }, [flow("x#1", "design")]); // prettier-ignore
  assert.equal(card.issue, "x#1");
  assert.equal(card.title, "x#1: Which one?");
  const named = freeQuestionCard({ question: "Which one?", recommendation: "a", issue: "x#1" }, []); // prettier-ignore
  assert.equal(named.issue, "x#1");
});
