// #230 slice 3: the form card shows each select option's meaning beside it and a fixed line on
// what Submit and Skip do. The card is folded from the server's form message by the reducer.
import { cleanup, mount, typeInto } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { reduce } from "../../core/reducer.js";
import { initialState } from "../../core/state.js";
import { appStore } from "../../core/store.js";
import { OTHER_LINE } from "./card-rules.js";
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
  const rows = [...container.querySelectorAll(".form-field:not(.form-other) .form-option")].map(
    (o) => [
      o.querySelector("button")?.textContent,
      o.querySelector(".form-option-meaning")?.textContent,
    ],
  );
  assert.deepEqual(rows, [
    ["Gold", "The theme uses the gold palette."],
    ["Bronze", "The theme uses the bronze palette."],
  ]);
});

/** A required select and a required multiselect, mounted with the store holding the card.
 * @returns {{ container: HTMLDivElement, sent: Record<string, any>[] }} */
function drawRequired() {
  const fields = [
    { ...INPUT.fields[0], required: true },
    { id: "parts", label: "Parts", type: "multiselect", required: true, options: [{ label: "Head", description: "d" }] }, // prettier-ignore
  ];
  const a = approval({ ...INPUT, fields });
  appStore.update((s) => ({ ...s, approvals: [a] }));
  /** @type {Record<string, any>[]} */ const sent = [];
  const { container } = mount(<FormCard approval={a} send={(m) => void sent.push(/** @type {any} */ (m))} />); // prettier-ignore
  return { container, sent };
}

/** @param {Element} c @param {string} label */
const buttonOf = (c, label) =>
  /** @type {HTMLButtonElement | undefined} */ ([...c.querySelectorAll("button")].find((b) => b.textContent === label)); // prettier-ignore

test("#288: the form shows one Other with its line; with words and no pick it goes past the required choices, words apart from the values", () => {
  const { container, sent } = drawRequired();
  assert.equal(container.querySelectorAll(".form-other").length, 1);
  assert.equal(buttonOf(container, "Other")?.disabled, true, "no words: Other waits");
  assert.equal(container.querySelector(".form-other-line")?.textContent, OTHER_LINE);
  typeInto(container.querySelector(".form-other textarea"), " neither, use the theme default ");
  buttonOf(container, "Other")?.click();
  assert.deepEqual(sent[0]?.payload, {
    values: { colour: "", parts: [] },
    other: "neither, use the theme default",
  });
});

test("#288: without words a required choice still blocks Submit", () => {
  const { container, sent } = drawRequired();
  act(() => {
    buttonOf(container, "Submit")?.click();
  });
  assert.equal(sent.length, 0);
  assert.equal(container.querySelectorAll(".form-field.invalid").length, 2);
});

test("the fixed line says what Submit and Skip do", () => {
  const { container } = mount(<FormCard approval={approval(INPUT)} send={() => undefined} />);
  const line = container.querySelector(".form-buttons-meaning")?.textContent;
  assert.equal(line, FORM_BUTTONS_MEANING);
  assert.match(line ?? "", /Submit .*Skip /);
});
