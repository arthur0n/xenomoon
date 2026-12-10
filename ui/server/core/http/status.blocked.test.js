// The project status of a board with an issue blocked at Publish (#159): waiting for the owner,
// with "blocked: #N" as the text the hub row shows.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { blockedIssues, statusPayload } = await import("./status.js");
const { screenOf } = await import("../../../app/src/pages/hub/rows.js");

const ENV = { name: "demo", path: "/p/demo", domain: "webapp", port: 3117, pid: 42 };
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
/** @param {{ pending?: [number, unknown][], busy?: boolean }} [o] */
const fake = (o = {}) =>
  /** @type {import("./status.js").StatusSession} */ (
    /** @type {unknown} */ ({
      pending: new Map(o.pending ?? []),
      busy: { value: o.busy ?? false },
      lastLine: "busy line",
      runningAgents: 0,
      activitySeq: 1,
    })
  );
const rec = { key: "k", code: "c", text: "t", part: "merge", at: "x" };
/** @param {string} id @param {string} issue @param {Record<string, unknown>} [over] */
const flowTask = (id, issue, over = {}) => ({
  id,
  kind: "flow",
  status: "in_progress",
  title: `#${issue} · Publish`,
  flow: { issue, at: "publish", triage: 0, fix: 0, ...over },
});

void test("only open flow tasks with a blocked record count, in board order", () => {
  const list = /** @type {import("../../../lib/types.js").Task[]} */ (
    /** @type {unknown} */ ([
      flowTask("t1", "7"),
      flowTask("t2", "12", { blocked: rec }),
      { ...flowTask("t3", "13", { blocked: rec }), status: "done" },
      { id: "t4", title: "plain", status: "pending", blocked: rec },
      flowTask("t5", "15", { blocked: rec }),
    ])
  );
  assert.deepEqual(blockedIssues(list), ["12", "15"]);
});

void test("a blocked issue makes a working project waiting, with 'blocked: #N' as its line", () => {
  const p = statusPayload([fake({ busy: true })], NOW, ENV, ["12", "15"]);
  assert.equal(p.state, "waiting");
  assert.equal(p.lastLine, "blocked: #12, #15");
  assert.equal(statusPayload([fake({ busy: true })], NOW, ENV).state, "working");
});

void test("a live card's text beats the blocked line", () => {
  const card = { type: "ask", resolve: () => {}, msg: { type: "ask", id: 1, reason: "Approve?" } };
  const p = statusPayload([fake({ pending: [[1, card]] })], NOW, ENV, ["12"]);
  assert.equal(p.state, "waiting");
  assert.equal(p.lastLine, "Approve?");
});

void test("the hub row shows a blocked project as needing the owner, with the reason", () => {
  const status = statusPayload([], NOW, ENV, ["12"]);
  const row = /** @type {import("../../../app/src/pages/hub/rows.js").HubViewRow} */ (
    /** @type {unknown} */ ({
      id: "a",
      install: "/i",
      name: "demo",
      project: "/p/demo",
      port: 3117,
      domain: null,
      state: "on",
      status,
    })
  );
  const s = screenOf(row);
  assert.equal(s.state, "needs-you");
  assert.equal(s.waiting, "blocked: #12");
});
