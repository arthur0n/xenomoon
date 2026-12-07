// design.js, the findings card with drops (#123 R7): a screen with kept findings shows under them
// one "N dropped" toggle with who and why; nothing kept shows the "0 kept, N dropped" screen with
// the reasons behind a toggle and one OK. One card is rendered, never the page, under the fake
// document of ./approvals-test-support.js.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  byNode,
  wire,
  renderDesign,
  restoreGlobals,
  resetWire,
  findings,
} from "./approvals-test-support.js";

after(restoreGlobals);
beforeEach(resetWire);

/** @typedef {import("../../../lib/types.js").DesignScreen} DesignScreen */

const DROPPED = [
  { id: "F2", by: /** @type {const} */ ("senior-analyst"), why: "not a real risk" },
  { id: "F5", by: /** @type {const} */ ("product-owner"), why: "the rule is settled" },
];

let nextId = 500;
/** @param {DesignScreen} input */
function draw(input) {
  const id = nextId++;
  const boot = `boot-${id}`;
  renderDesign(/** @type {never} */ ({ type: "design", id, boot, input }));
  const card = /** @type {import("./approvals-test-support.js").Node} */ (
    byNode("chat-inner").children.at(-1)
  );
  const all = card.querySelectorAll("button, details, summary, div");
  const buttons = all.filter((n) => n.tagName === "button").map((n) => n.textContent);
  /** @param {string} label */
  const click = (label) => {
    const b = all.find((n) => n.tagName === "button" && n.textContent === label);
    assert.ok(b?.onclick, `no button "${label}"`);
    b.onclick();
  };
  const fold = all.find((n) => n.className === "design-dropped");
  const foldText = fold
    ? fold.querySelectorAll("summary, div").map((n) => n.textContent)
    : undefined;
  return { id, boot, buttons, click, fold, foldText };
}

/** @param {string[]} kept @returns {DesignScreen} */
const withDrops = (kept) =>
  /** @type {DesignScreen} */ ({
    .../** @type {Extract<DesignScreen, { screen: "findings" }>} */ (findings(kept)),
    dropped: DROPPED,
  });

const REASONS = [
  "F2 — dropped by the senior-analyst: not a real risk",
  "F5 — dropped by the product-owner: the rule is settled",
];

void test("0 kept: one short screen, '0 kept, 2 dropped' with the reasons in a toggle, one OK (and Skip); OK sends the owner's OK", () => {
  const d = draw(withDrops([]));
  assert.equal(d.fold?.tagName, "details");
  assert.deepEqual(d.foldText, ["0 kept, 2 dropped", ...REASONS]);
  assert.deepEqual(d.buttons, ["OK", "Skip"]);
  d.click("OK");
  assert.deepEqual(wire, [
    { type: "reply", id: d.id, boot: d.boot, payload: { values: { noneKeptOk: true } } },
  ]);
});

void test("0 kept: closing the card with Skip sends no OK", () => {
  const d = draw(withDrops([]));
  d.click("Skip");
  assert.deepEqual(wire, [{ type: "reply", id: d.id, boot: d.boot, payload: { cancelled: true } }]);
});

void test("kept and dropped: the kept findings, then one 'N dropped' toggle with the reasons; Submit sends only the kept answers", () => {
  const d = draw(withDrops(["F1"]));
  assert.deepEqual(d.foldText, ["2 dropped", ...REASONS]);
  assert.equal(d.buttons.filter((b) => b === "Leave it").length, 1, "one kept finding drawn");
  d.click("Leave it");
  d.click("Submit");
  assert.deepEqual(wire, [
    { type: "reply", id: d.id, boot: d.boot, payload: { values: { findings: { F1: "leave" } } } },
  ]);
});

void test("no dropped list (an old card): no toggle; zero findings still shows Continue", () => {
  assert.equal(draw(findings(["F1"])).fold, undefined);
  const none = draw(findings([]));
  assert.equal(none.fold, undefined);
  assert.deepEqual(none.buttons, ["Continue", "Skip"]);
});
