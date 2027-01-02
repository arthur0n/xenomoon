// The weekly card's answer box (#326): one tick box per finding with its issue title only, one
// button that names the count ("File N issues") or "Close, file nothing", the answer once pressed,
// a filed finding's issue instead of its box; a crash shows in its PartGuard only.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { act } from "react";
import { afterEach, test } from "node:test";
import { PartGuard } from "../../components/PartGuard.jsx";
import WeeklyCard, { TICK_TRADE_OFF } from "./WeeklyCard.jsx";

afterEach(cleanup);

/** @type {import("../../../../lib/types.js").WeeklyRecord} */
const WEEKLY = {
  id: "weekly-2026-12-28T10-00-00-000Z-framework",
  run: "2026-12-28",
  report: "~/.xenomoon/mac-check/report-2026-12-28T10-00-00.000Z.txt",
  findings: [
    { n: 1, severity: "high", kind: "hole" },
    { n: 3, severity: "low", kind: "hole" },
  ],
};

test("tick boxes with the issue titles; the button files the ticked ones or closes", () => {
  /** @type {string[]} */
  const sent = [];
  const { container } = mount(<WeeklyCard weekly={WEEKLY} onAnswer={(t) => sent.push(t)} />);
  const items = [...container.querySelectorAll("li")].map((li) => li.textContent.trim());
  assert.deepEqual(items, [
    "Security hole 1 of the weekly review of 2026-12-28 (high)",
    "Security hole 3 of the weekly review of 2026-12-28 (low)",
  ]);
  const button = /** @type {HTMLButtonElement} */ (container.querySelector("button"));
  assert.equal(button.textContent, "Close, file nothing");
  const boxes = /** @type {HTMLInputElement[]} */ ([...container.querySelectorAll("input")]);
  act(() => {
    boxes[1]?.click();
  });
  assert.equal(button.textContent, "File 1 issue");
  act(() => {
    button.click();
  });
  assert.deepEqual(sent, ["File 1 issue: hole 3"]);
});

test("a hole and an alert with the same number are two findings with their own tick boxes", () => {
  /** @type {string[]} */
  const sent = [];
  const both = { ...WEEKLY, findings: [{ n: 1, severity: "high", kind: /** @type {const} */ ("hole") }, { n: 1, kind: /** @type {const} */ ("alert") }] }; // prettier-ignore
  const { container } = mount(<WeeklyCard weekly={both} onAnswer={(t) => sent.push(t)} />);
  const boxes = /** @type {HTMLInputElement[]} */ ([...container.querySelectorAll("input")]);
  assert.equal(boxes.length, 2);
  act(() => {
    boxes[1]?.click();
  });
  assert.equal(boxes[0]?.checked, false, "ticking the alert leaves hole 1 unticked");
  act(() => {
    /** @type {HTMLButtonElement} */ (container.querySelector("button")).click();
  });
  assert.deepEqual(sent, ["File 1 issue: alert 1"]);
});

test("an answered card shows its answer and no button; a filed finding shows its issue", () => {
  const filed = { ...WEEKLY, filed: { "hole 1": 42 } };
  const { container } = mount(<WeeklyCard weekly={filed} answer="File 1 issue: hole 1" onAnswer={() => {}} />); // prettier-ignore
  assert.equal(container.querySelector("button"), null);
  assert.equal(container.querySelector(".task-answer-done")?.textContent, "File 1 issue: hole 1");
  assert.equal(container.querySelector(".weekly-filed")?.textContent, "#42");
  assert.equal(container.querySelectorAll("input").length, 1);
});

test("a waiting card with a '#N' row keeps its button: Close or File goes out, the server finishes #N", () => {
  /** @type {string[]} */
  const sent = [];
  const filed = { ...WEEKLY, filed: { "hole 1": 42 } };
  const { container } = mount(<WeeklyCard weekly={filed} onAnswer={(t) => sent.push(t)} />);
  const button = /** @type {HTMLButtonElement} */ (container.querySelector("button"));
  assert.equal(button.disabled, false);
  act(() => {
    button.click();
  });
  act(() => {
    /** @type {HTMLInputElement} */ (container.querySelector("input")).click();
  });
  act(() => {
    button.click();
  });
  assert.deepEqual(sent, ["Close, file nothing", "File 1 issue: hole 3"]);
});

test("an issue filed in another repo shows as owner/repo#N", () => {
  const filed = { ...WEEKLY, filed: { "hole 1": 42 }, filedIn: "acme/findings" };
  const { container } = mount(<WeeklyCard weekly={filed} answer="File 1 issue: hole 1" onAnswer={() => {}} />); // prettier-ignore
  assert.equal(container.querySelector(".weekly-filed")?.textContent, "acme/findings#42");
});

test("a card with no private repo for findings shows why, has no tick box and only Close", () => {
  /** @type {string[]} */
  const sent = [];
  const closeOnly = { ...WEEKLY, noFindingsRepo: true };
  const { container } = mount(<WeeklyCard weekly={closeOnly} onAnswer={(t) => sent.push(t)} />);
  assert.equal(container.querySelector(".weekly-no-repo")?.textContent, "Nothing can be filed: a private repo for findings is not set."); // prettier-ignore
  assert.equal(container.querySelectorAll("input").length, 0, "no tick box, so no File button");
  const buttons = [...container.querySelectorAll("button")];
  assert.deepEqual(
    buttons.map((b) => b.textContent),
    ["Close, file nothing"],
  );
  act(() => {
    buttons[0]?.click();
  });
  assert.deepEqual(sent, ["Close, file nothing"]);
});

test("one fixed upside and downside above the list while there is a box to tick, else none (#350)", () => {
  /** @param {Partial<Parameters<typeof WeeklyCard>[0]>} props */
  const shown = (props) => {
    const { container } = mount(<WeeklyCard weekly={WEEKLY} onAnswer={() => {}} {...props} />);
    return [...container.querySelectorAll(".option-trade-off")];
  };
  const [pair, ...more] = shown({});
  assert.equal(more.length, 0, "one pair for two findings");
  assert.deepEqual(
    [...(pair?.children ?? [])].map((d) => d.textContent),
    [`Upside: ${TICK_TRADE_OFF.upside}`, `Downside: ${TICK_TRADE_OFF.downside}`],
  );
  assert.ok(pair?.nextElementSibling?.classList.contains("weekly-findings"), "above the list");
  assert.equal(shown({ weekly: { ...WEEKLY, noFindingsRepo: true } }).length, 0, "close only");
  assert.equal(shown({ answer: "Close, file nothing" }).length, 0, "answered");
  const filed = { "hole 1": 42, "hole 3": 43 };
  assert.equal(shown({ weekly: { ...WEEKLY, filed } }).length, 0, "every finding has its issue");
});

test("a crash of the weekly card shows in its PartGuard only", () => {
  const original = console.error;
  console.error = () => {};
  try {
    const bad = /** @type {never} */ (null);
    const { container } = mount(
      <PartGuard part="weekly card">
        <WeeklyCard weekly={bad} onAnswer={() => {}} />
      </PartGuard>,
    );
    assert.match(container.textContent, /The weekly card stopped working\./);
  } finally {
    console.error = original;
  }
});
