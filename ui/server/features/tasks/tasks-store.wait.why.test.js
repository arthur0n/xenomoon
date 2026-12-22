// #230: every wait card says why the owner is asked now. The server builds the why of its own
// waits (package, adopt, Publish review, develop → main review, used budget, red slice, lost card);
// a plain wait carries the agent's why (op "flow" `why`, kept as `flow.waitWhy`); a wait card
// without one is not opened (withWaitCard `refusal`, contextRefusal). Pure: lists in, lists out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { contextRefusal } from "../../../lib/card-context.js";
import { alertsOf } from "../../core/http/status.js";
import { move } from "./flow-machine.js";
import { setFlow } from "./flow-task.js";
import { repairWaits, withWaitCard } from "./tasks-store.wait.js";
import { LOST_CARD_WHY, WAIT_WHY } from "./tasks-store.wait.why.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
const NOW = "2026-12-22T00:00:00.000Z";
const HEAD = "ab12".repeat(10);
const W = "waiting-owner";

/** A board with the open flow task of #84 in `flow`. @param {Record<string, unknown>} flow
 * @returns {Task[]} */
const boardWith = (flow) => [
  /** @type {Task} */ ({
    id: "t1",
    title: "#84",
    owner: "agent",
    status: "in_progress",
    kind: "flow",
    created: NOW,
    flow: /** @type {any} */ ({ issue: "84", triage: 0, fix: 0, prFix: 0, ...flow }),
  }),
];

/** The card withWaitCard opens on `flow`, checked by contextRefusal. @param {Record<string, unknown>} flow
 * @param {string} [why] */
function cardOn(flow, why) {
  const res = withWaitCard(boardWith(flow), 84, NOW, "dev", why);
  const card = res.list.find((t) => t.id === res.card);
  assert.ok(card, res.refusal);
  const options = /** @type {{ label: string, meaning: string }[]} */ (card.options);
  assert.equal(contextRefusal({ about: card.title, why: card.why, options }), undefined);
  return card;
}

const REVIEW = { head: HEAD, counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, text: "## [P1] x\n- what: x breaks." }; // prettier-ignore

test("each wait the server opens names its own why", () => {
  const pkg = { packageAsk: { command: "npm i -D -E x@1.2.3", cwd: "/tmp/alpha-app" } };
  assert.equal(cardOn({ at: W, from: "build", ...pkg }).why, WAIT_WHY.package);
  const prs = [{ number: 5, title: "Part one", headRefName: "alpha-5" }];
  const adopt = { adoptAsk: { target: "main", prs, stops: ["push"] } };
  assert.equal(cardOn({ at: W, from: "build", ...adopt }).why, WAIT_WHY.adopt);
  assert.equal(cardOn({ at: W, from: "publish", review: REVIEW }).why, WAIT_WHY.review);
  const main = { ...REVIEW, mainPr: 7 };
  assert.equal(cardOn({ at: W, from: "publish", review: main }).why, WAIT_WHY.main);
});

test("a used budget is the why of the wait it forces", () => {
  const forced = move(/** @type {any} */ ({ issue: "84", at: "review", triage: 0, fix: 3, prFix: 0 }), "fix"); // prettier-ignore
  assert.equal(forced.state?.at, W);
  const card = cardOn(/** @type {any} */ (forced.state));
  assert.equal(card.why, "The fix budget is used (3/3); another round needs the owner's word.");
});

test("a stop the budget forces keeps the server's why, not the why the agent sent with another move", () => {
  const list = boardWith({ at: "review", fix: 3 });
  const res = setFlow(
    list,
    { issue: 84, to: "fix", why: "Continue implementing the change." },
    NOW,
  );
  const flow = /** @type {Record<string, unknown> | undefined} */ (res.list[0]?.flow);
  assert.ok(flow);
  assert.equal(flow.at, W);
  const budget = "The fix budget is used (3/3); another round needs the owner's word.";
  assert.equal(flow.waitWhy, budget);
  assert.equal(cardOn(flow).why, budget);
});

test("a plain wait shows the agent's kept why; with none the card is refused and names why", () => {
  const card = cardOn({ at: W, from: "build", waitWhy: "Only the owner has the test account." });
  assert.equal(card.why, "Only the owner has the test account.");
  const list = boardWith({ at: W, from: "build" });
  const res = withWaitCard(list, 84, NOW, "dev");
  assert.equal(res.card, undefined);
  assert.equal(res.list, list);
  assert.match(res.refusal ?? "", /no "why" \(why the owner is asked now\)/);
});

test("a lost card is rebuilt with the kept why; an old wait without one gets the lost-card sentence", () => {
  /** @param {Record<string, unknown>} flow */
  const repaired = (flow) => {
    const res = repairWaits(boardWith({ at: W, from: "build", wait: { card: "t9" }, ...flow }), NOW, () => ({})); // prettier-ignore
    return res.list.find((t) => t.id === res.cards[0]);
  };
  assert.equal(repaired({ waitWhy: "Only the owner has the test account." })?.why, "Only the owner has the test account."); // prettier-ignore
  assert.equal(repaired({})?.why, LOST_CARD_WHY);
});

test("the notification of a wait card stays its title (#211), never the why", () => {
  const card = cardOn({ at: W, from: "build", waitWhy: "Only the owner has the test account." });
  const alerts = alertsOf([card]).filter((a) => a.kind === "question");
  assert.deepEqual(alerts.map((a) => a.text), ["#84 stopped at Build. Choose where it goes next."]); // prettier-ignore
});
