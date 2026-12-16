// The issues the board reports blocked and a refused push the agent runs again itself (#177): try 1
// is agent work and is skipped; a stopped push and any other blocked record are listed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { blockedIssues } from "./flow-task.blocked.js";

/** @param {string} code @param {number} [tries] */
const rec = (code, tries) => ({
  key: `abc:${code}`,
  code,
  text: "t",
  part: "push",
  at: "x",
  ...(tries != null ? { tries } : {}),
});
/** @param {string} issue @param {ReturnType<typeof rec>} blocked */
const flowTask = (issue, blocked) => ({
  id: `t${issue}`,
  kind: "flow",
  status: "in_progress",
  title: `#${issue} · Publish`,
  created: "",
  owner: "agent",
  flow: { issue, at: "publish", triage: 0, fix: 0, blocked },
});

void test("a refused push at try 1 is skipped; try 2, push-owner and another code are listed", () => {
  const list = /** @type {import("../../../lib/types.js").Task[]} */ (
    /** @type {unknown} */ ([
      flowTask("1", rec("push-refused")),
      flowTask("2", rec("push-unread", 1)),
      flowTask("3", rec("push-refused", 2)),
      flowTask("4", rec("push-owner")),
      flowTask("5", rec("merge-refused")),
    ])
  );
  assert.deepEqual(blockedIssues(list), ["3", "4", "5"]);
});
