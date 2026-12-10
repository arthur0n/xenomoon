// #112 R11: the pure decisions on leaving Waiting for the owner — the owner's answer on the
// wait card (waitRefusal, answerWait) and build → waiting for the owner → design once per issue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { allowedMoves, answerWait, move, waitRefusal } from "./flow-machine.js";

/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
const W = "waiting-owner";
/** @param {Partial<WaitFlow>} over @returns {WaitFlow} */
const at = (over) => ({ issue: "84", at: "screening", triage: 0, fix: 0, ...over });

test("wait: every move out of Waiting for the owner is refused until the card's answer, naming the card", () => {
  const open = at({ at: W, from: "build", wait: { card: "t3" } });
  for (const to of ["build", "design"]) {
    assert.match(waitRefusal(open, to) ?? "", /^move to "\w+" refused: #84 .* on card t3\./);
  }
  const none = waitRefusal(at({ at: W, from: "build" }), "build");
  assert.match(none ?? "", /a wait card, and none is open/);
  const answered = at({ at: W, from: "build", wait: { card: "t3", answered: true } });
  assert.equal(waitRefusal(answered, "build"), undefined);
  assert.equal(waitRefusal(at({ at: "build" }), W), undefined, "entering the wait is not held");
  assert.equal(waitRefusal(at({ at: "needs-information", from: "build" }), "build"), undefined);
});

test("wait: answerWait takes the owner's answer on the open card once; any other is refused, state kept", () => {
  const open = at({ at: W, from: "build", wait: { card: "t3" } });
  const r = answerWait(open, "t3");
  assert.deepEqual(r.state?.wait, { card: "t3", answered: true });
  assert.deepEqual(open.wait, { card: "t3" }, "the input state is not changed");
  const again = answerWait(/** @type {WaitFlow} */ (r.state), "t3");
  assert.match(again.error ?? "", /card t3 refused: #84 already has the owner's answer/);
  assert.equal(again.state, undefined);
  assert.match(answerWait(open, "t9").error ?? "", /waits on card t3, not on t9/);
  assert.match(answerWait(at({ at: "build" }), "t3").error ?? "", /no open wait card/);
});

test("wait: leaving Waiting for the owner drops the card, so its answer cannot move the issue again", () => {
  const answered = at({ at: W, from: "build", wait: { card: "t3", answered: true } });
  const back = move(answered, "build").state;
  assert.equal(back?.at, "build");
  assert.equal(/** @type {WaitFlow} */ (back).wait, undefined);
  const reentered = /** @type {WaitFlow} */ (move(/** @type {WaitFlow} */ (back), W).state);
  assert.equal(reentered.wait, undefined, "a new stay starts with no card");
  assert.match(answerWait(reentered, "t3").error ?? "", /no open wait card/);
});

test("wait: build → waiting for the owner → design is allowed once per issue", () => {
  const first = at({ at: W, from: "build", fix: 1 });
  const design = /** @type {WaitFlow} */ (move(first, "design").state);
  assert.equal(design.at, "design");
  assert.equal(design.reworked, true);
  const again = /** @type {WaitFlow} */ (move({ ...design, at: "build" }, W).state);
  assert.equal(again.reworked, true);
  assert.deepEqual(allowedMoves(again), ["build"]);
  const r = move(again, "design");
  assert.equal(r.state, undefined);
  assert.match(
    r.error ?? "",
    /design is allowed once per issue, and #84 used it\. Allowed: build\./,
  );
  const plan = at({ at: W, from: "plan", reworked: true });
  assert.deepEqual(allowedMoves(plan), ["plan", "design"], "plan → design is not counted");
});
