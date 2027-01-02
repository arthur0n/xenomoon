// The chat card of a board question (#153, #230): each option's meaning is written beside its
// label; why now, findings, note and the typed-words line come from card-rules.js cardParts.
import { cleanup, domWindow, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { act } from "react";
import { afterEach, test } from "node:test";
import BoardAskCard from "./BoardAskCard.jsx";
import { OTHER_LABEL, OTHER_LINE } from "./card-rules.js";

afterEach(cleanup);

/** @typedef {import("../../../../lib/types.js").Task} Task */

const OPTIONS = [
  { label: "Go on at Plan", meaning: "keeps every approval" },
  {
    label: "Back to Design",
    meaning: "cancels the approved Design, its Codex attack and its slices",
  },
];

/** A question task with OPTIONS; a wait card when `wait`. @param {boolean} wait @returns {Task} */
function task(wait) {
  return {
    id: wait ? "t2" : "t3",
    title: "#84 stopped at Plan. Choose where it goes next.",
    owner: "user",
    status: "pending",
    kind: "question",
    created: "now",
    options: OPTIONS,
    ...(wait ? { issue: 84, wait: true } : { preset: "how-far" }),
  };
}

test("a wait card and a preset card both write each option's meaning beside its label (#230)", () => {
  const { container } = mount(
    <>
      <div id="wait">
        <BoardAskCard task={task(true)} send={() => undefined} />
      </div>
      <div id="preset">
        <BoardAskCard task={task(false)} send={() => undefined} />
      </div>
    </>,
  );
  for (const id of ["#wait", "#preset"]) {
    const rows = [...container.querySelectorAll(`${id} .wait-option`)];
    assert.deepEqual(
      rows.map((r) => [
        r.querySelector("button")?.textContent,
        r.querySelector(".wait-option-meaning")?.textContent,
      ]),
      OPTIONS.map((o) => [o.label, o.meaning]),
      id,
    );
  }
});

test("each option shows its upside and its downside; an old card and Other show none (#350)", () => {
  const options = OPTIONS.map((o, i) => ({ ...o, upside: `gain ${i}`, downside: `cost ${i}` }));
  const { container } = mount(
    <>
      <div id="both">
        <BoardAskCard task={{ ...task(true), options }} send={() => undefined} />
      </div>
      <div id="old">
        <BoardAskCard task={task(true)} send={() => undefined} />
      </div>
    </>,
  );
  const lines = [...container.querySelectorAll("#both .wait-option")].map((r) =>
    [...(r.querySelector(".option-trade-off")?.children ?? [])].map((l) => l.textContent),
  );
  assert.deepEqual(lines, [
    ["Upside: gain 0", "Downside: cost 0"],
    ["Upside: gain 1", "Downside: cost 1"],
  ]);
  assert.equal(container.querySelectorAll("#both .option-trade-off").length, 2, "none on Other");
  assert.equal(container.querySelectorAll("#old .wait-option").length, 2);
  assert.equal(container.querySelectorAll("#old .option-trade-off").length, 0);
});

test("the chat card draws why now, the findings, the note, and the fixed line on typed words (#230)", () => {
  const parts = { why: "Slice 2 failed its checks twice in Build.", findings: "## [P1] login bypass", note: "Card t1 replaced a lost card." }; // prettier-ignore
  const { preset: _preset, ...free } = task(false); // a free ask: no preset, no wait
  const { container } = mount(
    <>
      <div id="wait">
        <BoardAskCard task={{ ...task(true), ...parts }} send={() => undefined} />
      </div>
      <div id="free">
        <BoardAskCard task={free} send={() => undefined} />
      </div>
    </>,
  );
  const text = (/** @type {string} */ sel) => container.querySelector(sel)?.textContent;
  assert.equal(text("#wait .board-ask-why"), parts.why);
  assert.equal(text("#wait pre.board-ask-findings"), parts.findings);
  assert.equal(text("#wait .board-ask-note"), parts.note);
  assert.equal(text("#wait .board-ask-typed"), OTHER_LINE);
  assert.equal(text("#free .board-ask-typed"), OTHER_LINE);
  assert.equal(container.querySelector("#free .board-ask-why"), null);
});

test("a wait card with the review's findings shows them, line breaks kept, above its two options; one without shows none (#164)", () => {
  const findings = "P0 0 · P1 1 · P2 0 · P3 0 on commit abcdef012345\n\n## [P1] login bypass";
  const options = [
    {
      label: "Merge as it is",
      meaning: "accepts these findings on commit abcdef012345 and merges",
    },
    { label: "One more fix round", meaning: "back to Fix for one round" },
  ];
  const { container } = mount(
    <>
      <div id="review">
        <BoardAskCard task={{ ...task(true), options, findings }} send={() => undefined} />
      </div>
      <div id="plain">
        <BoardAskCard task={task(true)} send={() => undefined} />
      </div>
    </>,
  );
  const pre = container.querySelector("#review pre.board-ask-findings");
  assert.equal(pre?.textContent, findings);
  const labels = [...container.querySelectorAll("#review .wait-option button")].map((b) => b.textContent); // prettier-ignore
  assert.deepEqual(labels, ["Merge as it is", "One more fix round"]);
  assert.ok(pre && pre.compareDocumentPosition(container.querySelector("#review .wait-option") ?? pre) & 4, "findings above the options"); // prettier-ignore
  assert.equal(container.querySelector("#plain .board-ask-findings"), null);
});

test("a package wait card shows the command, why and the Design's External line, with Yes, run it and No (#179)", () => {
  const findings =
    "Command: npm i -D -E right-pad@1.0.0\nWhy it does not match: The Design does not name right-pad.\nThe Design's External line: no approved Design\nFolder: /p"; // prettier-ignore
  const options = [
    { label: "Yes, run it", meaning: "this exact command may run in /p while the issue stays at Build" }, // prettier-ignore
    { label: "No", meaning: "this command is refused; the issue goes back to Build" },
  ];
  const { container } = mount(<BoardAskCard task={{ ...task(true), options, findings }} send={() => undefined} />); // prettier-ignore
  assert.equal(container.querySelector("pre.board-ask-findings")?.textContent, findings);
  const labels = [...container.querySelectorAll(".wait-option button")].map((b) => b.textContent);
  assert.deepEqual(labels, ["Yes, run it", "No"]);
});

test("a refused pick gives the two answers back: after the server's task_refused they can be clicked again (#164)", () => {
  const options = [
    { label: "Merge as it is", meaning: "accepts these findings and merges" },
    { label: "One more fix round", meaning: "back to Fix for one round" },
  ];
  const t = { ...task(true), options };
  /** @type {object[]} */ const sent = [];
  const send = (/** @type {object} */ m) => void sent.push(m);
  const { container, rerender } = mount(<BoardAskCard task={t} send={send} />);
  const buttons = () => [...container.querySelectorAll(".wait-option button")].map((b) => /** @type {HTMLButtonElement} */ (b)); // prettier-ignore
  const sendButton = () => /** @type {HTMLButtonElement} */ (container.querySelector(".approval-actions button")); // prettier-ignore
  act(() => {
    buttons()[0]?.click();
  });
  assert.equal(sent.length, 0, "#304: a click on an option sends nothing");
  assert.equal(buttons()[0]?.getAttribute("aria-pressed"), "true");
  act(() => {
    sendButton().click();
  });
  assert.equal(sent.length, 1);
  assert.deepEqual(
    buttons().map((b) => b.disabled),
    [true, true],
    "waiting for the server",
  );
  rerender(<BoardAskCard task={{ ...t }} send={send} refusals={1} />);
  assert.deepEqual(
    buttons().map((b) => b.disabled),
    [false, false],
  );
  assert.equal(
    buttons()[0]?.getAttribute("aria-pressed"),
    "true",
    "#304: a refusal keeps the pick",
  );
  act(() => {
    buttons()[1]?.click();
  });
  act(() => {
    sendButton().click();
  });
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], { type: "task_update", op: "update", id: "t2", answer: "One more fix round" }); // prettier-ignore
});

/** Type `words` into the card's box. @param {Element} container @param {string} words */
function typeWords(container, words) {
  const input = /** @type {HTMLInputElement} */ (container.querySelector("input.cmd"));
  act(() => {
    const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set;
    set?.call(input, words);
    input.dispatchEvent(
      /** @type {Event} */ (
        /** @type {unknown} */ (new domWindow.Event("input", { bubbles: true }))
      ),
    );
  });
}

test("every card shows Other: words select it, a click sends nothing, Send sends the words with typed:true (#288, #304)", () => {
  /** @type {object[]} */ const sent = [];
  const send = (/** @type {object} */ m) => void sent.push(m);
  const { preset: _preset, ...free } = task(false);
  for (const t of [task(true), task(false), free]) {
    sent.length = 0;
    const { container } = mount(<BoardAskCard task={t} send={send} />);
    const other = /** @type {HTMLButtonElement} */ (container.querySelector(".board-ask-other button")); // prettier-ignore
    const sendButton = /** @type {HTMLButtonElement} */ (container.querySelector(".approval-actions button")); // prettier-ignore
    assert.equal(other.textContent, OTHER_LABEL, t.id);
    assert.equal(sendButton.textContent, "Send");
    assert.equal(other.disabled, true, "no words: Other waits for them");
    typeWords(container, " push it after the fix ");
    assert.equal(other.getAttribute("aria-pressed"), "true", "words select Other");
    act(() => {
      other.click();
    });
    assert.equal(other.getAttribute("aria-pressed"), "false", "a second click unselects");
    act(() => {
      other.click();
    });
    assert.equal(sent.length, 0, "a click on Other sends nothing");
    act(() => {
      sendButton.click();
    });
    assert.deepEqual(sent, [{ type: "task_update", op: "update", id: t.id, answer: "push it after the fix", typed: true }]); // prettier-ignore
    cleanup();
  }
});

test("#304: a re-ask with new options drops the pick, an unchanged refresh keeps it", () => {
  /** @type {object[]} */ const sent = [];
  const send = (/** @type {object} */ m) => void sent.push(m);
  const t = task(true);
  const { container, rerender } = mount(<BoardAskCard task={t} send={send} />);
  const option = (/** @type {number} */ i) => /** @type {HTMLButtonElement} */ ([...container.querySelectorAll(".wait-option button")][i]); // prettier-ignore
  const sendButton = () => /** @type {HTMLButtonElement} */ (container.querySelector(".approval-actions button")); // prettier-ignore
  act(() => {
    option(0).click();
  });
  rerender(<BoardAskCard task={{ ...t }} send={send} />);
  assert.equal(option(0).getAttribute("aria-pressed"), "true", "unchanged refresh keeps the pick");
  rerender(<BoardAskCard task={{ ...t, options: [{ label: "Go on at Plan", meaning: "now means something else" }] }} send={send} />); // prettier-ignore
  assert.equal(option(0).getAttribute("aria-pressed"), "false", "a re-ask drops the pick");
  assert.equal(sendButton().disabled, true, "no pick: Send waits");
  assert.equal(sent.length, 0);
});

/** The board card of `t` with its option buttons, Other and Send. @param {Task} t */
function drawBoard(t) {
  /** @type {object[]} */ const sent = [];
  const { container } = mount(<BoardAskCard task={t} send={(m) => void sent.push(m)} />);
  const option = (/** @type {number} */ i) => /** @type {HTMLButtonElement} */ ([...container.querySelectorAll(".wait-option button")][i]); // prettier-ignore
  const click = (/** @type {HTMLButtonElement | null} */ b) => {
    act(() => {
      b?.click();
    });
  };
  const sendButton = () => /** @type {HTMLButtonElement} */ (container.querySelector(".approval-actions button")); // prettier-ignore
  return { container, sent, option, click, sendButton };
}

const HOLD = { type: "task_update", op: "update", id: "t2", answer: "hold it", typed: true };

test("fix 1: words typed, then an option: the option waits and Send sends the words, as on the question card (#288)", () => {
  const b = drawBoard(task(true));
  typeWords(b.container, "hold it");
  assert.equal(b.option(1).disabled, true, "words typed: no option");
  b.click(b.option(1));
  assert.equal(b.option(1).getAttribute("aria-pressed"), "false");
  b.click(b.sendButton());
  assert.deepEqual(b.sent, [HOLD]);
});

test("fix 1: an option, then words typed: the words select Other and Send sends the words, never the option", () => {
  const b = drawBoard(task(true));
  b.click(b.option(1));
  assert.equal(b.option(1).getAttribute("aria-pressed"), "true");
  typeWords(b.container, "hold it");
  assert.equal(b.option(1).getAttribute("aria-pressed"), "false");
  b.click(b.sendButton());
  assert.deepEqual(b.sent, [HOLD]);
});

test("fix 2: a second click on the picked option unselects it; Send then waits", () => {
  const b = drawBoard(task(true));
  b.click(b.option(0));
  b.click(b.option(0));
  assert.equal(b.option(0).getAttribute("aria-pressed"), "false");
  assert.equal(b.sendButton().disabled, true);
});

test("a card closed by Other shows his words as the answer (#288)", () => {
  const closed = { ...task(true), status: /** @type {const} */ ("done"), other: "hold it" };
  const { container } = mount(<BoardAskCard task={closed} send={() => undefined} />);
  assert.equal(container.querySelector(".approval-resolved")?.textContent, "✓ Answered: Other: hold it"); // prettier-ignore
});

/** A removal card (#296) of `n` issues, its full list as the server writes it. @param {number} n
 * @returns {Task} */
function removalTask(n) {
  const lines = Array.from({ length: n }, (_, i) => `#${100 + i} at Screening: deletes its place in the flow; it has no approved Design.`); // prettier-ignore
  return {
    id: "rm-1",
    title: `Remove ${n} issues from the board?`,
    owner: "user",
    status: "pending",
    kind: "question",
    created: "now",
    preset: "remove-issues",
    options: [
      { label: "Yes, remove them", meaning: "Every issue listed leaves the board now." },
      { label: "No, keep them", meaning: "Nothing is removed." },
    ],
    removal: { issues: [], text: [...lines, "No waiting issue goes on.", "The GitHub issues stay open."].join("\n") }, // prettier-ignore
  };
}

test("a removal card shows its whole list, 30 issues uncut, with Yes and No (#296)", () => {
  const t = removalTask(30);
  const { container } = mount(<BoardAskCard task={t} send={() => undefined} />);
  const shown = container.querySelector("pre.board-ask-findings")?.textContent ?? "";
  assert.equal(shown, t.removal?.text);
  for (let i = 0; i < 30; i += 1) assert.match(shown, new RegExp(`#${100 + i} at Screening`));
  const labels = [...container.querySelectorAll(".wait-option button")].map((b) => b.textContent);
  assert.deepEqual(labels, ["Yes, remove them", "No, keep them"]);
});

test("after the click the card says what was removed; a card closed with no answer says Closed (#296)", () => {
  const outcome = "Removed from the board: #100, #101. Their GitHub issues stay open.";
  const done = { ...removalTask(2), status: /** @type {const} */ ("done"), answer: "Yes, remove them" }; // prettier-ignore
  const answered = { ...done, removal: { issues: [], text: "x", outcome } };
  const { container } = mount(
    <>
      <div id="answered">
        <BoardAskCard task={answered} send={() => undefined} />
      </div>
      <div id="closed">
        <BoardAskCard
          task={{
            ...removalTask(2),
            status: "done",
            note: "Closed: a newer removal order replaced this card. Nothing was removed.",
          }}
          send={() => undefined}
        />
      </div>
    </>,
  );
  const text = (/** @type {string} */ sel) => container.querySelector(sel)?.textContent;
  assert.equal(text("#answered .board-ask-note"), outcome);
  assert.equal(text("#answered .approval-resolved"), "✓ Answered: Yes, remove them");
  assert.equal(text("#closed .approval-resolved"), "Closed");
  assert.match(text("#closed .board-ask-note") ?? "", /Nothing was removed\./);
});
