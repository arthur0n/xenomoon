// The chat card of a wait card (#153): each option's meaning is written beside its label, because
// the pick is the flow move; a preset question keeps its meaning as the tooltip only.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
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
