// The Design card's "Decisions to keep" block (#76): drawn under the slices with each decision,
// its why and its audience label; absent, with no heading, when the design carries none.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import DesignCard from "./DesignCard.jsx";

afterEach(cleanup);

/** @typedef {import("../../../../lib/types.js").DesignKeep} DesignKeep */

/** A design card fixture; `keep` is put on the screen only when given.
 * @param {DesignKeep[]} [keep] @returns {import("../../core/state.js").Approval} */
function approval(keep) {
  return {
    id: 1,
    key: "b#1#1",
    kind: "design",
    boot: "b",
    replay: "{}",
    at: 0,
    design: {
      screen: "design",
      issue: 76,
      title: "Design of #76",
      lines: [{ id: "ui", label: "UI", text: "A card block" }],
      slices: [{ n: 1, title: "Only slice", text: "Draw it" }],
      loss: false,
      ...(keep ? { keep } : {}),
    },
  };
}

test("the card draws the decisions to keep after the slices, and nothing without them", () => {
  const keep = /** @type {DesignKeep[]} */ ([
    { sentence: "Records are one file each", why: "a diff names it", audience: "client" },
    { sentence: "The key stays local", why: "it is a secret", audience: "internal" },
  ]);
  const { container } = mount(
    <>
      <div id="with">
        <DesignCard approval={approval(keep)} send={() => undefined} />
      </div>
      <div id="without">
        <DesignCard approval={approval()} send={() => undefined} />
      </div>
    </>,
  );
  const block = container.querySelector("#with .design-keep");
  assert.ok(block, "the block is drawn");
  const text = String(block.textContent);
  assert.match(text, /^Decisions to keep/);
  assert.match(text, /Approving the design also keeps these as records in the project library\./);
  const entries = block.querySelectorAll(".design-keep-entry");
  assert.equal(entries.length, 2);
  assert.equal(entries[1]?.querySelector(".design-badge")?.textContent, "internal");
  assert.equal(entries[1]?.querySelector(".design-label")?.textContent, "The key stays local");
  assert.equal(entries[1]?.querySelector(".design-text")?.textContent, "it is a secret");
  const slice = container.querySelector("#with .design-block");
  assert.notEqual(slice, block, "the slices come first");
  const without = String(container.querySelector("#without")?.textContent);
  assert.equal(container.querySelector("#without .design-keep"), null);
  assert.doesNotMatch(without, /Decisions to keep/);
});
