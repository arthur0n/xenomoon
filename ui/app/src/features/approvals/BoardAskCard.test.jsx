// The chat card of a wait card (#153): each option's meaning is written beside its label, because
// the pick is the flow move; a preset question keeps its meaning as the tooltip only.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { act } from "react";
import { afterEach, test } from "node:test";
import BoardAskCard from "./BoardAskCard.jsx";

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
    title: "#84 is waiting for the owner (from Plan). Where does it go next?",
    owner: "user",
    status: "pending",
    kind: "question",
    created: "now",
    options: OPTIONS,
    ...(wait ? { issue: 84, wait: true } : { preset: "how-far" }),
  };
}

test("a wait card writes each option's meaning beside its label; a preset card does not", () => {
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
  const rows = [...container.querySelectorAll("#wait .wait-option")];
  assert.deepEqual(
    rows.map((r) => [
      r.querySelector("button")?.textContent,
      r.querySelector(".wait-option-meaning")?.textContent,
    ]),
    OPTIONS.map((o) => [o.label, o.meaning]),
  );
  assert.equal(container.querySelector("#preset .wait-option-meaning"), null);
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
  act(() => {
    buttons()[0]?.click();
  });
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
  act(() => {
    buttons()[1]?.click();
  });
  assert.equal(sent.length, 2);
});
