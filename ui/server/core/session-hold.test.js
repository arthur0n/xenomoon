// holdsOpen (#192): each reason holds a session open on its own, an unreadable board holds, and a
// quiet session with a readable board whose questions are not its own does not. Pure, no disk.
import { test } from "node:test";
import assert from "node:assert/strict";
import { holdsOpen, holdReason, askedCard, openPushes } from "./session-hold.js";

/** @typedef {import("./session-hold.js").HoldSession} HoldSession */
/** @typedef {import("../../lib/types.js").Task} Task */

/** A quiet session; `o` overrides its fields. @param {Record<string, unknown>} [o] @returns {HoldSession} */
const quiet = (o = {}) =>
  /** @type {HoldSession} */ (
    /** @type {unknown} */ ({
      key: "key-1",
      id: "k1", // askedBy names the session by its SDK id (#327)
      pending: new Map(),
      busy: { value: false },
      runningAgents: 0,
      textWait: { sent: false, line: "" },
      ...o,
    })
  );
/** @param {Partial<Task>} t @returns {Task} */
const task = (t) => /** @type {Task} */ ({ id: "q1", title: "Which db?", owner: "user", status: "pending", kind: "question", ...t }); // prettier-ignore
/** @type {import("./feature-port.js").BoardRead} */
const EMPTY = { ok: true, tasks: [] };

test("a quiet session with a readable board does not hold", () => {
  assert.equal(holdsOpen(quiet(), EMPTY), false);
  assert.equal(holdReason(quiet(), EMPTY), "");
});

for (const [reason, session] of /** @type {Array<[string, HoldSession]>} */ ([
  ["working", quiet({ busy: { value: true } })],
  ["agents", quiet({ runningAgents: 2 })],
  ["input", quiet({ inbox: { pushes: 3, settled: [] }, answeredPushes: 2 })],
  ["retry", quiet({ retry: "waiting" })],
  ["retry", quiet({ retry: "held" })],
  ["card", quiet({ pending: new Map([[1, { type: "ask" }]]) })],
  ["text wait", quiet({ textWait: { sent: true, line: "Shall I go on?" } })],
])) {
  test(`holds on its own: ${reason}`, () => {
    assert.equal(holdReason(session, EMPTY), reason);
    assert.equal(holdsOpen(session, EMPTY), true);
  });
}

test("an unreadable board holds a quiet session", () => {
  assert.equal(holdReason(quiet(), { ok: false }), "board unreadable");
  assert.equal(holdsOpen(quiet(), { ok: false }), true);
});

test("an open board question the session asked holds it; another's, or a done one, does not", () => {
  const mine = { ok: true, tasks: [task({ askedBy: "k1" })] };
  assert.equal(holdReason(quiet(), /** @type {never} */ (mine)), "board card");
  const others = { ok: true, tasks: [task({ askedBy: "k2" }), task({ askedBy: "k1", status: "done" }), task({ askedBy: "k1", kind: "flow" })] }; // prettier-ignore
  assert.equal(holdsOpen(quiet(), /** @type {never} */ (others)), false);
});

test("askedCard finds the session's open question; openPushes counts unanswered, unsettled pushes", () => {
  const q = task({ askedBy: "k1" });
  assert.equal(askedCard("k1", [task({ askedBy: "k2" }), q]), q);
  assert.equal(askedCard("k1", []), undefined);
  assert.equal(openPushes({ inbox: { pushes: 5, settled: [2, 4] }, answeredPushes: 2 }), 2);
  assert.equal(openPushes({}), 0);
});
