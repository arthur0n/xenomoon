// The stuck state (#130): a busy session silent for STUCK_AFTER_MS reports "stuck" with `since`.
// Pure tests over hand-built LiveSession-like fakes; time is the `now` argument, no waiting.
// Static imports HOIST above any statement, so the env must be set via a dynamic import chain.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { statusPayload, STUCK_AFTER_MS } = await import("./status.js");

/** @typedef {import("./status.js").StatusSession} StatusSession */

const ENV = { name: "demo", path: "/p/demo", domain: "webapp", port: 3117, pid: 42 };
const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);

/** @param {{ busy?: boolean, lastMessageAt?: number, pending?: boolean, runningAgents?: number }} o
 * @returns {StatusSession} */
function fake(o) {
  return /** @type {StatusSession} */ (
    /** @type {unknown} */ ({
      pending: new Map(o.pending ? [[1, { type: "ask", resolve: () => {}, msg: {} }]] : []),
      busy: { value: o.busy ?? false },
      lastLine: "",
      runningAgents: o.runningAgents ?? 0,
      activitySeq: 0,
      lastMessageAt: o.lastMessageAt,
    })
  );
}

test("the stuck threshold is 15 minutes", () => {
  assert.equal(STUCK_AFTER_MS, 15 * 60 * 1000);
});

test("busy and silent 15 minutes reports stuck with since = the last message time", () => {
  const last = NOW - STUCK_AFTER_MS;
  const p = statusPayload([fake({ busy: true, lastMessageAt: last })], NOW, ENV);
  assert.equal(p.state, "stuck");
  assert.equal(p.since, new Date(last).toISOString());
});

test("busy below 15 minutes stays working, with no since", () => {
  const p = statusPayload(
    [fake({ busy: true, lastMessageAt: NOW - STUCK_AFTER_MS + 1 })],
    NOW,
    ENV,
  );
  assert.equal(p.state, "working");
  assert.equal("since" in p, false);
});

test("not busy is never stuck, however long the silence", () => {
  const old = NOW - 10 * STUCK_AFTER_MS;
  assert.equal(statusPayload([fake({ lastMessageAt: old })], NOW, ENV).state, "idle");
  const agents = statusPayload([fake({ lastMessageAt: old, runningAgents: 1 })], NOW, ENV);
  assert.equal(agents.state, "working");
});

test("waiting on the owner beats stuck", () => {
  const old = NOW - 2 * STUCK_AFTER_MS;
  const p = statusPayload([fake({ busy: true, lastMessageAt: old, pending: true })], NOW, ENV);
  assert.equal(p.state, "waiting");
  assert.equal("since" in p, false);
});

test("one stuck session among working ones: stuck, since = the oldest stuck message", () => {
  const a = NOW - 3 * STUCK_AFTER_MS;
  const b = NOW - 2 * STUCK_AFTER_MS;
  const sessions = [
    fake({ busy: true, lastMessageAt: NOW - 1000 }),
    fake({ busy: true, lastMessageAt: b }),
    fake({ busy: true, lastMessageAt: a }),
  ];
  const p = statusPayload(sessions, NOW, ENV);
  assert.equal(p.state, "stuck");
  assert.equal(p.since, new Date(a).toISOString());
});
