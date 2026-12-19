// #191, rewritten by #217: Ready, not published → Fix is free (no Codex review sent it): not
// counted, never refused, no wait. An issue that waited from it before #217 still returns to it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FIX_LIMIT, allowedMoves, fromLegacyTitle, move, title } from "./flow-machine.js";

/** @param {Partial<import("../../../lib/types.js").FlowState>} over */
const at = (over) => ({ issue: "84", at: "ready-not-published", triage: 0, fix: 0, prFix: 0, ...over }); // prettier-ignore

test("Ready, not published → Fix is not counted", () => {
  const r = move(at({ fix: 1 }), "fix");
  assert.equal(r.error, undefined);
  assert.equal(r.state?.at, "fix");
  assert.equal(r.state?.fix, 1);
});

test("Ready, not published → Fix at the used fix count moves to Fix, with no wait", () => {
  const r = move(at({ fix: FIX_LIMIT }), "fix");
  assert.equal(r.error, undefined);
  assert.deepEqual([r.state?.at, r.state?.fix, r.state?.from], ["fix", FIX_LIMIT, undefined]);
});

test("a wait from Ready, not published made before #217 offers only that return", () => {
  const forced = at({ at: "waiting-owner", from: "ready-not-published", wait: { card: "c1", answered: true } }); // prettier-ignore
  assert.deepEqual(allowedMoves(forced), ["ready-not-published"]);
  assert.equal(move(forced, "proof").state, undefined);
  assert.equal(move(forced, "ready-not-published").state?.at, "ready-not-published");
});

test("a hand-written title of that wait keeps its origin", () => {
  const s = fromLegacyTitle(title({ ...at({}), at: "waiting-owner", from: "ready-not-published" }));
  assert.equal(s?.from, "ready-not-published");
});
