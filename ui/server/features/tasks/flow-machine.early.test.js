// #215: an issue closed on GitHub before Contract goes to Done from Screening, Direction, or
// Waiting for the owner entered from one of them, only with the store's `closedFrom` mark.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DONE, STEP_IDS, closedStep, move } from "./flow-machine.js";

/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
/** @param {Partial<WaitFlow>} f @returns {WaitFlow} */
const at = (f) => ({ issue: "84", at: "screening", triage: 0, fix: 0, prFix: 0, ...f });

test("Done from Screening, Direction and a wait entered from them, with the closed mark: done, closedFrom kept, wait dropped", () => {
  for (const s of [
    at({ at: "screening", closedFrom: "screening" }),
    at({ at: "direction", closedFrom: "direction" }),
    at({ at: "waiting-owner", from: "screening", wait: { card: "t2" }, closedFrom: "screening" }),
    at({ at: "waiting-owner", from: "direction", closedFrom: "direction" }),
  ]) {
    const r = move(s, DONE);
    assert.equal(r.error, undefined, s.at);
    assert.equal(r.done, true);
    assert.equal(r.state?.at, DONE);
    assert.equal(r.state?.closedFrom, s.closedFrom);
    assert.equal(r.state?.from, undefined);
    assert.equal(r.state?.wait, undefined);
  }
});

test("without the closed mark, or with a mark of another step, Done before Proof stays refused", () => {
  for (const s of [
    at({ at: "screening" }),
    at({ at: "direction" }),
    at({ at: "waiting-owner", from: "direction" }),
    at({ at: "direction", closedFrom: "screening" }),
  ])
    assert.match(move(s, DONE).error ?? "", /^move to "done" refused/, s.at);
});

test("the closed mark opens no Done from Triage, a later step or a wait entered from one", () => {
  for (const step of STEP_IDS.filter((s) => !["screening", "direction", "proof"].includes(s))) {
    const s = at({ at: step, closedFrom: "screening" });
    assert.match(move(s, DONE).error ?? "", /refused/, step);
    assert.equal(closedStep(s), undefined, step);
  }
  const w = at({ at: "waiting-owner", from: "contract", closedFrom: "direction" });
  assert.match(move(w, DONE).error ?? "", /refused/);
  assert.equal(closedStep(at({ at: "needs-information", from: "screening" })), undefined);
});

test("Done from Proof is unchanged: allowed with no mark", () => {
  const r = move(at({ at: "proof" }), DONE);
  assert.equal(r.done, true);
  assert.equal(r.state?.closedFrom, undefined);
});
