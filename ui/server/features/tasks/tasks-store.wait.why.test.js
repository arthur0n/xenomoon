// #230: every wait card says why the owner is asked now. The server builds the why of its own
// waits (package, adopt, Publish review, develop → main review, used budget, red slice, lost card);
// a plain wait carries the agent's why (op "flow" `why`, kept as `flow.waitWhy`); a wait card
// without one is not opened (withWaitCard `refusal`, contextRefusal). Pure: lists in, lists out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { contextRefusal } from "../../../lib/card-context.js";
import { optionLabel } from "../../../lib/question-preset.js";
import { STOP_LABELS } from "../../../lib/stop-points.js";
import { alertsOf } from "../../core/http/status.js";
import { move } from "./flow-machine.js";
import { setFlow } from "./flow-task.js";
import { assertTradeOffs } from "./question-test-support.js";
import { repairWaits, withWaitCard } from "./tasks-store.wait.js";
import { cardRefused, LOST_CARD_WHY, WAIT_WHY } from "./tasks-store.wait.why.js";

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
/** A kept review whose one P0 an agent rejected. */
const P0_REVIEW = {
  ...REVIEW,
  counts: { p0: 1, p1: 0, p2: 0, p3: 0 },
  findings: [{ id: "F1", severity: "P0", title: "x", text: "x breaks.", rejection: { kind: "cannot-happen", reason: "r", evidence: "a.js:1", head: HEAD, by: "senior-analyst", at: NOW } }], // prettier-ignore
};
/** Every stop an adopt card can offer. */
const STOPS = /** @type {const} */ (["merged", "pr-main", "merged-main", "live"]);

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

/** One wait of every kind: its flow and the labels its card shows. */
const WAITS = /** @type {[string, Record<string, unknown>, string[]][]} */ ([
  ["return only", { from: "screening" }, ["Go on at Screening"]],
  ["a move that cancels", { from: "build" }, ["Go on at Build", "Back to Design"]],
  ["Contract to Proof", { from: "contract" }, ["Go on at Contract", "Go to Proof"]],
  ["Proof failed", { from: "proof" }, ["Go on at Proof", "Go to Proof failed"]],
  ["used budget", { from: "review", fix: 3, waitWhy: "The fix budget is used (3/3)." }, ["Go on at Review"]], // prettier-ignore
  ["package", { from: "build", packageAsk: { command: "npm i -D -E x@1.2.3", cwd: "/tmp/alpha-app" } }, ["Yes, run it", "No"]], // prettier-ignore
  ["records", { from: "build", recordsAsk: { count: 2, trial: "2 rows", command: "node fix.js", cwd: "/tmp/alpha-app", undo: "node undo.js" } }, ["Yes, change them", "No"]], // prettier-ignore
  ["parts", { from: "publish", partsAsk: { parts: 51, commit: HEAD } }, ["Review all 51 parts", "Do not review now"]], // prettier-ignore
  ["adopt", { from: "build", adoptAsk: { target: "main", prs: [{ number: 5, title: "One", headRefName: "alpha-5" }], stops: STOPS } }, [...STOPS.map((s) => `Adopt, How far: ${STOP_LABELS[s]}`), "No"]], // prettier-ignore
  ["accept", { from: "fix", acceptKnown: true }, ["Go on at Fix", "Accept"]],
  ["review", { from: "publish", review: REVIEW }, ["Merge as it is", "One more fix round"]],
  ["develop to main", { from: "publish", review: { ...REVIEW, mainPr: 7 } }, ["Merge as it is", "Do not merge"]], // prettier-ignore
  ["rejected P0", { from: "publish", review: P0_REVIEW }, ["Rejection stands", "Fix it"]],
]);

test("every kind of wait stores an upside and a downside on each option (#350)", () => {
  for (const [kind, flow, labels] of WAITS) {
    const { options = [] } = cardOn({ at: W, waitWhy: "The owner must choose.", ...flow });
    assert.deepEqual(options.map(optionLabel), labels, kind);
    assertTradeOffs(options, kind);
  }
});

test("an issue whose stop has no known step offers every step, each with both texts (#350)", () => {
  const { options = [] } = cardOn({ at: W, waitWhy: "The owner must choose." });
  assert.ok(options.length > 3);
  assertTradeOffs(options, "no known step");
});

test("the return, a move that cancels and any other move each have their own pair (#350)", () => {
  const pair = (/** @type {string} */ from, /** @type {number} */ i) => {
    const o = cardOn({ at: W, from, waitWhy: "The owner must choose." }).options?.[i];
    return typeof o === "object" ? `${o.upside} ${o.downside}` : "";
  };
  const pairs = [pair("build", 0), pair("build", 1), pair("contract", 1), pair("proof", 1)];
  assert.equal(new Set(pairs).size, 4);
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

test("the advice to send the why comes only when the why is what is missing (#350)", () => {
  const flow = { at: W, from: "build" };
  const noWhy = withWaitCard(boardWith(flow), 84, NOW, "dev");
  assert.match(cardRefused(noWhy, 84), /no "why".*Send the why with the move: .*issue:84/);
  const other = withWaitCard(boardWith(flow), 84, NOW, "dev", "w".repeat(501));
  assert.match(cardRefused(other, 84), /^op "flow" refused: card refused: its "why" has 501/);
  assert.doesNotMatch(cardRefused(other, 84), /Send the why/);
});
