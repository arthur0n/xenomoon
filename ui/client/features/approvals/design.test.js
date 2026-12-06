// design.js (#113): the pure answer rules (isNoChange, answerKeys, missingAnswer) and the smallest
// render of each owner screen. The module loads under the minimal fake document of
// ./approvals-test-support.js; a click is the real onclick, and what reaches the wire is recorded.
// The replay tests (same id drawn again) are in ./approvals.replay.test.js.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  Node,
  byNode,
  wire,
  isNoChange,
  answerKeys,
  missingAnswer,
  renderDesign,
  sliceBlock,
  restoreGlobals,
  resetWire,
  slice,
  design,
  findings,
} from "./approvals-test-support.js";

after(restoreGlobals);
beforeEach(resetWire);

/** @typedef {import("../../../lib/types.js").DesignScreen} DesignScreen */

let nextId = 100;
/** Draw a screen and return its card, every node under it listed once, and a finder for a button.
 * @param {DesignScreen} input */
function draw(input) {
  const id = nextId++;
  const boot = `boot-${id}`; // each card its own boot, so a reply naming another card's boot shows
  const chat = byNode("chat-inner");
  renderDesign(/** @type {never} */ ({ type: "design", id, boot, input }));
  const card = /** @type {Node} */ (chat.children.at(-1));
  const all = card.querySelectorAll("button, input, textarea, div, b");
  const buttons = all.filter((n) => n.tagName === "button");
  return {
    id,
    boot,
    all,
    /** @param {string} label @param {number} [nth] the nth button with that label */
    click: (label, nth = 0) => {
      const b = buttons.filter((x) => x.textContent === label)[nth];
      assert.ok(b?.onclick, `no button "${label}" #${nth}`);
      b.onclick();
    },
    /** @param {string} tag */
    first: (tag) => /** @type {Node} */ (all.find((n) => n.tagName === tag)),
  };
}

void test("isNoChange: any case and padding is true, other text is false", () => {
  assert.equal(isNoChange("no change"), true);
  assert.equal(isNoChange("  No Change "), true);
  assert.equal(isNoChange("no changes needed"), false);
  assert.equal(isNoChange("none"), true);
  assert.equal(isNoChange("  NONE "), true);
  assert.equal(isNoChange("nothing changes here"), false);
});

void test("answerKeys: one slice is key 1, several are their numbers, findings are their ids", () => {
  assert.deepEqual(answerKeys(design([slice(4)])), ["1"]);
  assert.deepEqual(answerKeys(design([slice(1), slice(2), slice(3)])), ["1", "2", "3"]);
  assert.deepEqual(answerKeys(findings(["f1", "f7"])), ["f1", "f7"]);
});

void test("missingAnswer design: an unanswered slice blocks, first one first", () => {
  const two = design([slice(1), slice(2)]);
  assert.deepEqual(missingAnswer(two, {}), { kind: "slice", key: "1" });
  assert.deepEqual(missingAnswer(two, { slices: { 1: "approve" } }), { kind: "slice", key: "2" });
  assert.deepEqual(missingAnswer(two, { slices: { 1: "approve", 2: "maybe" } }), {
    kind: "slice",
    key: "2",
  });
});

void test("missingAnswer design: loss needed only when all approved; change needs its text", () => {
  const lossy = design([slice(1), slice(2)], true);
  const approved = { slices: { 1: "approve", 2: "approve" } };
  assert.deepEqual(missingAnswer(lossy, approved), { kind: "loss" });
  assert.equal(missingAnswer(lossy, { ...approved, loss: "accept" }), null);
  const changed = { slices: { 1: "approve", 2: "change" } };
  assert.deepEqual(missingAnswer(lossy, changed), { kind: "change" });
  assert.deepEqual(missingAnswer(lossy, { ...changed, change: "   " }), { kind: "change" });
  assert.equal(missingAnswer(lossy, { ...changed, change: "fix 2" }), null);
});

void test("missingAnswer findings: unanswered or invalid blocks; all answered, zero findings pass", () => {
  const two = findings(["a", "b"]);
  assert.deepEqual(missingAnswer(two, { findings: { a: "leave" } }), { kind: "finding", key: "b" });
  assert.deepEqual(missingAnswer(two, { findings: { a: "leave", b: "approve" } }), {
    kind: "finding",
    key: "b",
  });
  assert.equal(missingAnswer(two, { findings: { a: "leave", b: "change" } }), null);
  assert.equal(missingAnswer(findings([]), {}), null);
});

void test("renderDesign: submit with nothing answered sends nothing; once answered it sends one reply", () => {
  const d = draw(design([slice(1), slice(2)]));
  d.click("Submit");
  assert.equal(wire.length, 0);
  d.click("Approve", 0);
  d.click("Approve", 1);
  d.click("Submit");
  assert.deepEqual(wire, [
    {
      type: "reply",
      id: d.id,
      boot: d.boot,
      payload: { values: { slices: { 1: "approve", 2: "approve" } } },
    },
  ]);
});

void test("renderDesign: a shown loss must be ticked, and the tick goes out as loss accept", () => {
  const d = draw(design([slice(1), slice(2)], true));
  d.click("Approve", 0);
  d.click("Approve", 1);
  d.click("Submit");
  assert.equal(wire.length, 0);
  const box = d.first("input");
  box.checked = true;
  assert.ok(box.onchange);
  box.onchange();
  d.click("Submit");
  assert.deepEqual(wire, [
    {
      type: "reply",
      id: d.id,
      boot: d.boot,
      payload: { values: { slices: { 1: "approve", 2: "approve" }, loss: "accept" } },
    },
  ]);
});

void test("renderDesign: zero findings shows Continue, which sends empty findings", () => {
  const d = draw(findings([]));
  d.click("Continue");
  assert.deepEqual(wire, [
    { type: "reply", id: d.id, boot: d.boot, payload: { values: { findings: {} } } },
  ]);
});

void test("renderDesign: Skip sends cancelled without any answer", () => {
  const d = draw(findings(["a"]));
  d.click("Skip");
  assert.deepEqual(wire, [{ type: "reply", id: d.id, boot: d.boot, payload: { cancelled: true } }]);
});

void test("renderDesign: one slice shows its title and text, one approve/change pair, answer under key 1", () => {
  const one = design([
    { n: 1, title: "Remove historical records", text: "Delete records older than 30 days" },
  ]);
  const d = draw(one);
  const texts = d.all.map((n) => n.text);
  assert.ok(texts.some((t) => t.includes("Remove historical records")));
  assert.ok(texts.includes("Delete records older than 30 days"));
  const labels = d.all.filter((n) => n.tagName === "button").map((n) => n.textContent);
  assert.equal(labels.filter((l) => l === "Approve").length, 1);
  assert.equal(labels.filter((l) => l === "Change").length, 1);
  d.click("Approve");
  d.click("Submit");
  assert.deepEqual(wire, [
    { type: "reply", id: d.id, boot: d.boot, payload: { values: { slices: { 1: "approve" } } } },
  ]);
});

void test("renderDesign: server text with <b> is text in the DOM, not an element", () => {
  const evil = design([{ n: 1, title: "<b>t</b>", text: "<b>bold</b>" }, slice(2)]);
  const d = draw(evil);
  const texts = d.all.map((n) => n.textContent).join("|");
  assert.ok(texts.includes("<b>bold</b>"));
  assert.equal(
    d.all.some((n) => n.tagName === "b"),
    false,
  );
});

void test("sliceBlock: a marked slice shows its mark in plain words between its text and the answer control; an unmarked one renders as before", () => {
  const control = /** @type {HTMLElement} */ (/** @type {unknown} */ (new Node("div")));
  const parts = (/** @type {Node} */ b) => b.children.map((c) => [c.className, c.textContent]);
  const plain = /** @type {Node} */ (/** @type {unknown} */ (sliceBlock(slice(2), true, control)));
  assert.deepEqual(parts(plain), [
    ["design-block-head", "2. Slice 2"],
    ["design-text", "text 2"],
    ["", ""],
  ]);
  const mark = /** @type {Node} */ (
    /** @type {unknown} */ (sliceBlock({ ...slice(2), together: [3, 4] }, true, control))
  );
  assert.deepEqual(parts(mark), [
    ["design-block-head", "2. Slice 2"],
    ["design-text", "text 2"],
    ["design-text muted", "Can be built together with slices 3 and 4."],
    ["", ""],
  ]);
});

void test("sliceBlock: of three payload slices only the marked one shows a mark; an empty together shows none", () => {
  const control = /** @type {HTMLElement} */ (/** @type {unknown} */ (new Node("div")));
  const rows = [{ ...slice(1), together: [] }, { ...slice(2), together: [3] }, slice(3)].map((s) =>
    /** @type {Node} */ (/** @type {unknown} */ (sliceBlock(s, true, control))).children.map(
      (c) => c.className,
    ),
  );
  assert.deepEqual(rows, [
    ["design-block-head", "design-text", ""],
    ["design-block-head", "design-text", "design-text muted", ""],
    ["design-block-head", "design-text", ""],
  ]);
});

/** A findings screen of `[id, serious, view?]` rows.
 * @param {Array<[string, string, string?]>} rows @returns {DesignScreen} */
const screenOf = (rows) =>
  /** @type {never} */ ({
    screen: "findings",
    issue: 1,
    title: "T",
    findings: rows.map(([id, serious, view]) => ({
      id,
      serious,
      wrong: "w",
      happens: "h",
      suggests: "s",
      original: "o",
      view,
      why: `why ${id}`,
    })),
  });
/** The buttons of a drawn finding screen, in order, as their labels.
 * @param {ReturnType<typeof draw>} d */
const labels = (d) => d.all.filter((n) => n.tagName === "button").map((n) => n.textContent);
/** The answer button `label` of the nth finding block, and whether it is the selected one.
 * @param {ReturnType<typeof draw>} d @param {string} label @param {number} nth */
const answerBtn = (d, label, nth) =>
  /** @type {Node} */ (d.all.filter((n) => n.tagName === "button" && n.textContent === label)[nth]);
const isPicked = (/** @type {Node} */ b) => b.classList.contains("primary");

void test("findings view line: agrees and disagrees show their words and data-view; no view shows no line", () => {
  const d = draw(
    screenOf([
      ["a", "small", "agree"],
      ["b", "small", "disagree"],
      ["c", "small"],
    ]),
  );
  const lines = d.all.filter((n) => n.className === "design-view");
  assert.deepEqual(
    lines.map((n) => [n.textContent, n.dataset.view]),
    [
      ["Agent: agrees — why a", "agree"],
      ["Agent: disagrees — why b", "disagree"],
    ],
  );
});

void test("findings groups: only the seriousness present, in the order must fix, should fix, small", () => {
  const d = draw(
    screenOf([
      ["a", "small"],
      ["b", "must fix"],
      ["c", "small"],
    ]),
  );
  const groups = labels(d).filter((l) => /all /.test(l ?? ""));
  assert.deepEqual(groups, [
    "Change all must fix",
    "Leave all must fix",
    "Change all small",
    "Leave all small",
  ]);
  const all = draw(
    screenOf([
      ["a", "small"],
      ["b", "should fix"],
      ["c", "must fix"],
    ]),
  );
  assert.deepEqual(
    labels(all)
      .filter((l) => /all /.test(l ?? ""))
      .map((l) => l?.split(" all ")[1]),
    ["must fix", "must fix", "should fix", "should fix", "small", "small"],
  );
});

void test("findings group click: selects each matching finding, writes its answer, clears invalid, sends nothing", () => {
  const d = draw(
    screenOf([
      ["a", "small"],
      ["b", "must fix"],
      ["c", "small"],
    ]),
  );
  d.click("Submit"); // refused: marks the first unanswered block (a) invalid
  const blockA = /** @type {Node} */ (answerBtn(d, "Leave it", 0).parent?.parent);
  assert.ok(blockA.classList.contains("invalid"));
  d.click("Leave all small");
  assert.equal(wire.length, 0);
  assert.equal(blockA.classList.contains("invalid"), false);
  assert.deepEqual(
    [0, 1, 2].map((i) => isPicked(answerBtn(d, "Leave it", i))),
    [true, false, true],
  );
  assert.deepEqual(
    [0, 1, 2].map((i) => isPicked(answerBtn(d, "Change the design", i))),
    [false, false, false],
  );
  d.click("Change all small"); // flips the matching ones, the other seriousness stays untouched
  assert.deepEqual(
    [0, 1, 2].map((i) => isPicked(answerBtn(d, "Change the design", i))),
    [true, false, true],
  );
  assert.deepEqual(
    [0, 2].map((i) => isPicked(answerBtn(d, "Leave it", i))),
    [false, false],
  );
  assert.equal(wire.length, 0);
});

void test("findings group click then one flipped: Submit sends the mixed answers", () => {
  const d = draw(
    screenOf([
      ["a", "small"],
      ["b", "small"],
      ["c", "must fix"],
    ]),
  );
  d.click("Leave all small");
  d.click("Change all must fix");
  d.click("Change the design", 1); // flip b by hand: its own button is the second "Change the design"
  d.click("Submit");
  assert.deepEqual(wire, [
    {
      type: "reply",
      id: d.id,
      boot: d.boot,
      payload: { values: { findings: { a: "leave", b: "change", c: "change" } } },
    },
  ]);
});
