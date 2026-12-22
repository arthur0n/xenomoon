// #230 slice 3: the form card shows each select option's meaning beside it and a fixed line on
// what Submit and Skip do. The card is folded from the server's form message by the reducer.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { reduce } from "../../core/reducer.js";
import { initialState } from "../../core/state.js";
import FormCard, { FORM_BUTTONS_MEANING } from "./FormCard.jsx";

afterEach(cleanup);

/** The card's approval as the reducer folds a form message with `input`.
 * @param {Record<string, unknown>} input */
function approval(input) {
  const msg = { type: "form", id: 1, boot: "b", agent: "main", input };
  const a = reduce(initialState(), /** @type {any} */ (msg)).approvals[0];
  assert.ok(a);
  return a;
}

const INPUT = {
  title: "Pick the colour",
  description: "The theme is built next and needs its colour.",
  fields: [
    {
      id: "colour",
      label: "Colour",
      type: "select",
      options: [
        { label: "Gold", description: "The theme uses the gold palette." },
        { label: "Bronze", description: "The theme uses the bronze palette." },
      ],
    },
  ],
};

test("each select option is drawn with its meaning beside it", () => {
  const { container } = mount(<FormCard approval={approval(INPUT)} send={() => undefined} />);
  const rows = [...container.querySelectorAll(".form-option")].map((o) => [
    o.querySelector("button")?.textContent,
    o.querySelector(".form-option-meaning")?.textContent,
  ]);
  assert.deepEqual(rows, [
    ["Gold", "The theme uses the gold palette."],
    ["Bronze", "The theme uses the bronze palette."],
  ]);
});

test("the fixed line says what Submit and Skip do", () => {
  const { container } = mount(<FormCard approval={approval(INPUT)} send={() => undefined} />);
  const line = container.querySelector(".form-buttons-meaning")?.textContent;
  assert.equal(line, FORM_BUTTONS_MEANING);
  assert.match(line ?? "", /Submit .*Skip /);
});
