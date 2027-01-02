// The task panel's row of a board question (#230) draws the same view as the chat card
// (card-rules.js cardParts through rowView): why now, the findings, the note, each option with
// its meaning, and the fixed line on typed words under the answer box.
import { cleanup, domWindow, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { act } from "react";
import { afterEach, test } from "node:test";
import TaskRow from "./TaskRow.jsx";
import TaskAnswer from "./TaskAnswer.jsx";
import { NEXT_STATUS, TICK } from "./task-rules.js";
import { rowView } from "./tasks-view.js";
import { OTHER_LABEL, OTHER_LINE } from "../approvals/card-rules.js";

afterEach(cleanup);

/** @typedef {import("../../../../lib/types.js").Task} Task */

const OPTIONS = [
  { label: "Go on at Build", meaning: "keeps every approval" },
  { label: "Back to Design", meaning: "cancels the approved Design, its Codex attack and its slices" }, // prettier-ignore
];

/** A wait card of #84 with why, findings and note. @type {Task} */
const WAIT = {
  id: "t2",
  title: "#84 stopped at Build. Choose where it goes next.",
  owner: "user",
  status: "pending",
  kind: "question",
  created: "now",
  options: OPTIONS,
  issue: 84,
  wait: true,
  why: "Slice 2 failed its checks twice in Build.",
  findings: "## [P1] login bypass",
  note: "Card t1 replaced a lost card.",
};

/** The panel's row of `task` with its answer box. @param {Task} task */
function row(task) {
  const question = rowView(task, TICK, NEXT_STATUS).question;
  assert.ok(question);
  return (
    <TaskRow task={task} send={() => undefined}>
      <TaskAnswer question={question} onAnswer={() => undefined} />
    </TaskRow>
  );
}

test("the panel row of a wait card draws why now, findings, note, meanings and the kept-words line", () => {
  const { container } = mount(row(WAIT));
  const text = (/** @type {string} */ sel) => container.querySelector(sel)?.textContent;
  assert.equal(text(".task-title"), WAIT.title);
  assert.equal(text(".task-why"), WAIT.why);
  assert.equal(text("pre.board-ask-findings"), WAIT.findings);
  assert.equal(text(".task-body > .task-note:not(.task-why)"), WAIT.note);
  const options = [...container.querySelectorAll(".task-answer-option")].map((o) => [
    o.querySelector("button")?.textContent,
    o.querySelector(".task-note")?.textContent,
  ]);
  assert.deepEqual(options, OPTIONS.map((o) => [o.label, o.meaning])); // prettier-ignore
  assert.equal(text(".task-typed"), OTHER_LINE);
});

test("the panel row shows each option's upside and downside; an old card shows none (#350)", () => {
  const options = OPTIONS.map((o, i) => ({ ...o, upside: `gain ${i}`, downside: `cost ${i}` }));
  const shown = (/** @type {Task} */ t) =>
    [...mount(row(t)).container.querySelectorAll(".option-trade-off > div")].map((d) => d.textContent); // prettier-ignore
  const want = OPTIONS.flatMap((_, i) => [`Upside: gain ${i}`, `Downside: cost ${i}`]);
  assert.deepEqual(shown({ ...WAIT, options }), want);
  assert.deepEqual(shown(WAIT), []);
});

test("the panel row of a free question says its typed words are the answer; no why, no findings", () => {
  const { wait: _w, issue: _i, why: _y, findings: _f, ...free } = WAIT;
  const { container } = mount(row(free));
  assert.equal(container.querySelector(".task-typed")?.textContent, OTHER_LINE);
  assert.equal(container.querySelector(".task-why"), null);
  assert.equal(container.querySelector("pre.board-ask-findings"), null);
});

// #338: no layout engine here, so the test holds what decides the layout: only a row that carries
// the pin takes the four-column rule; the shared rule keeps three. The real heights need the browser.
test("a task or to-do row with the pin takes the four-column rule; a pinless row keeps the shared one (#338)", () => {
  const css = readFileSync(new URL("./tasks-board.css", import.meta.url), "utf8");
  const columns = (/** @type {string} */ sel) =>
    new RegExp(`(?:^|\\n)${sel.replace(/\./g, "\\.")} \\{[^}]*grid-template-columns: ([^;]+);`).exec(css)?.[1]; // prettier-ignore
  assert.equal(columns(".task-row"), "auto minmax(0, 1fr) auto");
  assert.equal(columns(".task-row.has-pin"), "auto minmax(0, 1fr) auto auto");
  /** @type {Task} */ const base = { id: "t1", title: "a", owner: "user", status: "pending", created: "now" }; // prettier-ignore
  const pinned = [
    base,
    { ...base, persistent: true },
    { ...base, owner: "agent" },
    { ...base, owner: "agent", persistent: true },
  ];
  /** @type {Task[]} */ const pinless = [{ ...base, kind: "objective" }, WAIT, { ...base, nextIssue: /** @type {Task["nextIssue"]} */ ({}) }]; // prettier-ignore
  for (const [task, hasPin] of [
    ...pinned.map((t) => [t, true]),
    ...pinless.map((t) => [t, false]),
  ]) {
    const { container } = mount(
      <TaskRow task={/** @type {Task} */ (task)} send={() => undefined} />,
    );
    const r = container.querySelector(".task-row");
    assert.equal(r?.classList.contains("has-pin"), hasPin, JSON.stringify(task));
    assert.equal(r?.querySelector(".task-pin") !== null, hasPin);
    cleanup();
  }
});

test("the panel row shows Other: it sends the typed words as typed, and a row closed by Other shows them (#288)", () => {
  /** @type {[string, boolean][]} */ const sent = [];
  const question = rowView(WAIT, TICK, NEXT_STATUS).question;
  assert.ok(question);
  const { container } = mount(
    <TaskAnswer question={question} onAnswer={(text, typed) => void sent.push([text, typed])} />,
  );
  const other = /** @type {HTMLButtonElement} */ (container.querySelector(".task-answer-other button")); // prettier-ignore
  assert.equal(other.textContent, OTHER_LABEL);
  assert.equal(other.disabled, true, "no words: Other waits for them");
  const input = /** @type {HTMLInputElement} */ (
    container.querySelector("input.task-answer-input")
  );
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, "hold it"); // prettier-ignore
    input.dispatchEvent(
      /** @type {Event} */ (
        /** @type {unknown} */ (new domWindow.Event("input", { bubbles: true }))
      ),
    );
  });
  act(() => {
    other.click();
  });
  assert.deepEqual(sent, [["hold it", true]]);
  cleanup();
  const closed = rowView({ ...WAIT, status: "done", other: "hold it" }, TICK, NEXT_STATUS).question;
  assert.equal(closed?.answered, "✓ Other: hold it");
});
