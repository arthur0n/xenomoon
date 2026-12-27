// The Design card over an approved Design (#292): a slice approved before is folded and not asked;
// changed lines and decisions are marked, removed slices listed; with no slice asked, one answer
// "Approve the changed lines" / "Change", which counts as a pick for Other (#288).
import { cleanup, mount, typeInto } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { appStore } from "../../core/store.js";
import DesignCard from "./DesignCard.jsx";

afterEach(cleanup);

/** @typedef {Extract<import("../../../../lib/types.js").DesignScreen, { screen: "design" }>} Screen */

const LINES = [
  { id: "ui", label: "UI", text: "A card block" },
  { id: "test", label: "Test and proof", text: "unit test: new a.test.js" },
];
const S1 = { n: 1, title: "One", text: "first text" };
const S2 = { n: 2, title: "Two", text: "second text" };
const KEEP = [{ sentence: "Kept", why: "w", audience: /** @type {const} */ ("internal") }];

/** Draws `over` on a Design card held by the store; collects what it sends.
 * @param {Partial<Screen>} over */
function draw(over) {
  /** @type {Screen} */
  const input = { screen: "design", issue: 292, title: "Design", lines: LINES, slices: [S1, S2], loss: false, ...over }; // prettier-ignore
  const a = { id: 1, key: "b#1#1", kind: /** @type {const} */ ("design"), boot: "b", replay: "{}", design: input }; // prettier-ignore
  appStore.update((s) => ({ ...s, approvals: [a] }));
  /** @type {Record<string, any>[]} */ const sent = [];
  const { container } = mount(<DesignCard approval={a} send={(m) => void sent.push(/** @type {any} */ (m))} />); // prettier-ignore
  /** @param {string} label */
  const pick = (label) => {
    act(() => {
      /** @type {HTMLButtonElement | undefined} */ ([...container.querySelectorAll(".design-choice button")].find((b) => b.textContent === label))?.click(); // prettier-ignore
    });
  };
  const submit = () => {
    act(() => {
      /** @type {HTMLButtonElement | null} */ (container.querySelector(".approval-actions .btn.primary"))?.click(); // prettier-ignore
    });
  };
  return { container, sent, pick, submit };
}

test("fix 4: a removed decision to keep is listed by name before the one answer", () => {
  const { container } = draw({ slices: [{ ...S1, approved: true }, { ...S2, approved: true }], changed: { lines: [], keep: [], removed: [], removedKeep: ["Local key"] } }); // prettier-ignore
  const block = container.querySelector(".design-removed-keep");
  assert.equal(block?.textContent, "Removed decisions to keepLocal key");
  const answer = container.querySelector(".design-lines-answer");
  assert.ok(answer && block.compareDocumentPosition(answer) & 4, "listed before the answer");
});

test("one changed slice: the approved one is folded with no buttons, only the changed one is asked and sent", () => {
  const { container, sent, pick, submit } = draw({ slices: [{ ...S1, approved: true }, S2], changed: { lines: [], keep: [], removed: [], removedKeep: [] } }); // prettier-ignore
  const folded = container.querySelector("details.design-folded");
  assert.match(folded?.querySelector("summary")?.textContent ?? "", /1\. One Approved before/);
  assert.equal(folded?.querySelector(".design-choice"), null, "no buttons on the folded slice");
  assert.equal(folded?.hasAttribute("open"), false, "folded until a click");
  assert.equal(container.querySelectorAll(".design-choice").length, 1);
  pick("Approve");
  submit();
  assert.deepEqual(sent[0]?.payload, { values: { slices: { 2: "approve" } } });
});

test("a change only to general lines: the line and decision marked, removed slices listed, one answer", () => {
  const { container, sent, pick, submit } = draw({ slices: [{ ...S1, approved: true }, { ...S2, approved: true }], keep: KEEP, changed: { lines: ["test"], keep: [0], removed: [{ n: 3, title: "Three" }], removedKeep: [] } }); // prettier-ignore
  const rows = [...container.querySelectorAll(".design-row")];
  assert.deepEqual(
    rows.map((r) => !!r.querySelector('[data-mark="changed"]')),
    [false, true],
  );
  assert.ok(container.querySelector(".design-keep-entry [data-mark='changed']"), "decision marked");
  assert.match(container.querySelector(".design-removed")?.textContent ?? "", /Removed slices3\. Three/); // prettier-ignore
  const buttons = [...container.querySelectorAll(".design-choice button")].map(
    (b) => b.textContent,
  );
  assert.deepEqual(buttons, ["Approve the changed lines", "Change"]);
  submit();
  assert.equal(sent.length, 0, "nothing sent before the answer");
  assert.ok(
    container.querySelector(".design-lines-answer.invalid"),
    "the answer is marked missing",
  );
  pick("Approve the changed lines");
  submit();
  assert.deepEqual(sent[0]?.payload, { values: { slices: {}, lines: "approve" } });
});

test("the changed lines' Change with words is a change request, not Other; words alone stay Other", () => {
  const over = { slices: [{ ...S1, approved: /** @type {const} */ (true) }], changed: { lines: ["ui"], keep: [], removed: [], removedKeep: [] } }; // prettier-ignore
  const asked = draw(over);
  asked.pick("Change");
  typeInto(asked.container.querySelector("textarea.form-input"), "shorter");
  asked.submit();
  assert.deepEqual(asked.sent[0]?.payload, { values: { slices: {}, lines: "change", change: "shorter" } }); // prettier-ignore
  cleanup();
  const words = draw(over);
  typeInto(words.container.querySelector("textarea.form-input"), "shorter");
  words.submit();
  assert.deepEqual(words.sent[0]?.payload, { values: { other: "shorter" } });
});

test("a first showing (no changed) asks every slice and draws no mark", () => {
  const { container } = draw({});
  assert.equal(container.querySelectorAll(".design-choice").length, 2);
  assert.equal(container.querySelector("[data-mark]"), null);
  assert.equal(container.querySelector(".design-lines-answer"), null);
});
