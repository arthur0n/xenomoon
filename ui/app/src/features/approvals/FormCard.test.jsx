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
  assert.equal(buttonOf(container, "Other")?.getAttribute("aria-pressed"), "true", "#304: words select Other"); // prettier-ignore
  assert.equal(sent.length, 0, "#304: typing sends nothing");
  act(() => {
    buttonOf(container, "Send")?.click();
  });
  assert.deepEqual(sent[0]?.payload, {
    values: { colour: "", parts: [] },
    other: "neither, use the theme default",
  });
});

test("#288: without words a required choice still blocks Send", () => {
  const { container, sent } = drawRequired();
  act(() => {
    buttonOf(container, "Send")?.click();
  });
  assert.equal(sent.length, 0);
  assert.equal(container.querySelectorAll(".form-field.invalid").length, 2);
});

test("the fixed line says what Send and Skip do", () => {
  const { container } = mount(<FormCard approval={approval(INPUT)} send={() => undefined} />);
  const line = container.querySelector(".form-buttons-meaning")?.textContent;
  assert.equal(line, FORM_BUTTONS_MEANING);
  assert.match(line ?? "", /Send .*Skip, then Send/);
});

test("#304: Skip only selects; Send closes the form unanswered; the field option shows as selected", () => {
  const { container, sent } = drawRequired();
  /** @param {string} label */
  const click = (label) => {
    act(() => {
      buttonOf(container, label)?.click();
    });
  };
  click("Gold");
  assert.equal(buttonOf(container, "Gold")?.getAttribute("aria-pressed"), "true");
  assert.equal(buttonOf(container, "Gold")?.classList.contains("primary"), false);
  click("Skip");
  assert.equal(sent.length, 0, "a click on Skip sends nothing");
  assert.equal(buttonOf(container, "Skip")?.getAttribute("aria-pressed"), "true");
  click("Send");
  assert.deepEqual(sent[0]?.payload, { cancelled: true });
});

test("fix 2: a second click on Skip unselects it, and Send sends the filled answers", () => {
  const { container, sent } = drawRequired();
  /** @param {string} label */
  const click = (label) => {
    act(() => {
      buttonOf(container, label)?.click();
    });
  };
  click("Skip");
  click("Skip");
  assert.equal(buttonOf(container, "Skip")?.getAttribute("aria-pressed"), "false");
  click("Gold");
  click("Head");
  click("Send");
  assert.deepEqual(sent[0]?.payload, { values: { colour: "Gold", parts: ["Head"] } });
});

test("fix 2: Other unselected with words typed: Send waits; Other again sends the words", () => {
  const { container, sent } = drawRequired();
  typeInto(container.querySelector(".form-other textarea"), "neither");
  act(() => {
    buttonOf(container, "Other")?.click();
  });
  assert.equal(buttonOf(container, "Other")?.getAttribute("aria-pressed"), "false");
  assert.equal(buttonOf(container, "Send")?.disabled, true, "words never go out unshown");
  act(() => {
    buttonOf(container, "Other")?.click();
  });
  act(() => {
    buttonOf(container, "Send")?.click();
  });
  assert.deepEqual(sent[0]?.payload, { values: { colour: "", parts: [] }, other: "neither" });
});

test("#350: each option and each tick box shows its upside and downside; a form without them looks as before", () => {
  const both = { upside: "It is ready.", downside: "It is slow." };
  const lines = ["Upside: It is ready.", "Downside: It is slow."];
  const select = { ...INPUT.fields[0], options: INPUT.fields[0]?.options.map((o) => ({ ...o, ...both })) }; // prettier-ignore
  const tick = { id: "docs", label: "Also the docs", type: "checkbox", ...both };
  const draw = (/** @type {unknown[]} */ fields) =>
    mount(<FormCard approval={approval({ ...INPUT, fields })} send={() => undefined} />).container;
  const shown = draw([select, { ...select, id: "more", type: "multiselect" }, tick]);
  const pairs = [...shown.querySelectorAll(".option-trade-off")].map((p) => [...p.children].map((c) => c.textContent)); // prettier-ignore
  assert.deepEqual(pairs, [lines, lines, lines, lines, lines]);
  const old = draw([INPUT.fields[0], { id: "docs", label: "Also the docs", type: "checkbox" }]);
  assert.equal(old.querySelectorAll(".option-trade-off").length, 0);
});

test("#350: a pick on a confirm field comes back under the field's id, and with no pick Send waits", () => {
  // What the form tool sends for a confirm field (form-tool.context.test.js checks that shape).
  const picks = ["Right", "Something is wrong", "Not needed"].map((label) => ({ label, description: "d" })); // prettier-ignore
  const fields = [{ id: "facts", label: "To confirm", type: "note", value: "Dark." }, { id: "ok", label: "Right?", type: "select", required: true, options: picks }]; // prettier-ignore
  const a = approval({ ...INPUT, fields });
  appStore.update((s) => ({ ...s, approvals: [a] }));
  /** @type {Record<string, any>[]} */ const sent = [];
  const { container } = mount(<FormCard approval={a} send={(m) => void sent.push(/** @type {any} */ (m))} />); // prettier-ignore
  /** @param {string} label */
  const click = (label) => {
    act(() => {
      buttonOf(container, label)?.click();
    });
  };
  click("Send");
  assert.equal(sent.length, 0);
  click("Right");
  click("Send");
  assert.deepEqual(sent[0]?.payload, { values: { ok: "Right" } });
});
