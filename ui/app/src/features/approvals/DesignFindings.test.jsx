// #272: the findings screen (Stop 2) names the Claude reviewer when it did the attack with Codex
// off, so an Opus review is visible; a Codex attack (no reviewer) shows no such line.
// #288: every Design screen (both short findings screens, the findings form, the Design screen)
// shows Other, whose words go alone as `{ other }`.
import { cleanup, mount, typeInto } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { appStore } from "../../core/store.js";
import DesignCard from "./DesignCard.jsx";
import DesignFindings from "./DesignFindings.jsx";

afterEach(cleanup);

/** @typedef {Extract<import("../../../../lib/types.js").DesignScreen, { screen: "findings" }>} FindingsScreen */

/** The screen with no findings, `reviewer` only when given. @param {string} [reviewer]
 * @returns {FindingsScreen} */
const screen = (reviewer) => ({ screen: "findings", issue: 272, title: "Findings", findings: [], ...(reviewer ? { reviewer } : {}) }); // prettier-ignore

/** @param {FindingsScreen} input @returns {import("../../core/state.js").Approval} */
const approval = (input) => ({ id: 1, key: "b#1#1", kind: "design", boot: "b", replay: "{}", design: input }); // prettier-ignore

test("Reviewed by Claude <model> when Claude attacked; no line when Codex did", () => {
  const claude = screen("Claude claude-opus-5-6");
  const codex = screen();
  const { container } = mount(
    <>
      <div id="claude">
        <DesignFindings approval={approval(claude)} send={() => undefined} input={claude} />
      </div>
      <div id="codex">
        <DesignFindings approval={approval(codex)} send={() => undefined} input={codex} />
      </div>
    </>,
  );
  const line = container.querySelector("#claude .design-reviewer");
  assert.equal(line?.textContent, "Reviewed by Claude claude-opus-5-6");
  assert.equal(container.querySelector("#codex .design-reviewer"), null);
});

/** One kept finding. @type {FindingsScreen["findings"][number]} */
const finding = { id: "F1", serious: "small", wrong: "w", happens: "h", suggests: "s", original: "o", view: "agree", why: "y" }; // prettier-ignore

/** Mount `input` on its card with the store holding it; collect what it sends.
 * @param {import("../../../../lib/types.js").DesignScreen} input */
function drawSending(input) {
  const a = { ...approval(/** @type {FindingsScreen} */ (input)), design: input };
  appStore.update((s) => ({ ...s, approvals: [a] }));
  /** @type {Record<string, any>[]} */ const sent = [];
  const { container } = mount(<DesignCard approval={a} send={(m) => void sent.push(/** @type {any} */ (m))} />); // prettier-ignore
  /** @param {string} label */
  const button = (label) =>
    /** @type {HTMLButtonElement | undefined} */ ([...container.querySelectorAll(".approval-actions button")].find((b) => b.textContent === label)); // prettier-ignore
  return { container, sent, button };
}

const DROPPED = [{ id: "F1", by: /** @type {const} */ ("senior-analyst"), why: "build detail" }];
const SLICE_SCREEN = /** @type {import("../../../../lib/types.js").DesignScreen} */ ({ screen: "design", issue: 288, title: "Design", lines: [], slices: [{ n: 1, title: "One", text: "t" }], loss: false }); // prettier-ignore

for (const [
  name,
  input,
] of /** @type {Array<[string, import("../../../../lib/types.js").DesignScreen]>} */ ([
  ["the 0 kept, N dropped screen", { ...screen(), dropped: DROPPED }],
  ["the found-nothing screen", screen()],
  ["the findings form", { ...screen(), findings: [finding] }],
  ["the Design screen", SLICE_SCREEN],
])) {
  test(`#288: ${name} shows Other; with words it sends { other } alone: never an OK, an answer or an approval`, () => {
    const { container, sent, button } = drawSending(input);
    assert.equal(button("Other")?.disabled, true, "no words: Other waits");
    assert.match(container.querySelector(".form-other-line")?.textContent ?? "", /Other approves nothing/); // prettier-ignore
    const boxes = container.querySelectorAll("textarea.form-input");
    typeInto(boxes[boxes.length - 1] ?? null, " split the slice first ");
    // The short screens' words already select Other; a click there would unselect it.
    if (button("Other")?.getAttribute("aria-pressed") !== "true") {
      act(() => {
        button("Other")?.click();
      });
    }
    assert.equal(sent.length, 0, "#304: a click on Other sends nothing");
    assert.equal(button("Other")?.getAttribute("aria-pressed"), "true");
    button("Send")?.click();
    assert.deepEqual(sent[0]?.payload, { values: { other: "split the slice first" } });
  });

  test(`#288: on ${name}, words typed with nothing picked and the main button send { other }: never an OK, an answer or an approval`, () => {
    const { container, sent } = drawSending(input);
    const boxes = container.querySelectorAll("textarea.form-input");
    typeInto(boxes[boxes.length - 1] ?? null, " split the slice first ");
    /** @type {HTMLButtonElement | null} */ (container.querySelector(".approval-actions .btn.primary"))?.click(); // prettier-ignore
    assert.deepEqual(sent[0]?.payload, { values: { other: "split the slice first" } });
  });
}

test("#288: words with a pick stay a change request; nothing typed and nothing picked sends nothing", () => {
  const empty = drawSending(SLICE_SCREEN);
  act(() => {
    empty.button("Send")?.click();
  });
  assert.equal(empty.sent.length, 0);
  cleanup();
  const picked = drawSending(SLICE_SCREEN);
  act(() => {
    /** @type {HTMLButtonElement | undefined} */ ([...picked.container.querySelectorAll(".design-choice button")].find((b) => b.textContent === "Change"))?.click(); // prettier-ignore
  });
  typeInto(picked.container.querySelector("textarea.form-input"), "split it");
  assert.equal(picked.button("Other")?.getAttribute("aria-pressed"), "false", "#304: the What to change box selects nothing"); // prettier-ignore
  picked.button("Send")?.click();
  assert.deepEqual(picked.sent[0]?.payload, { values: { slices: { 1: "change" }, change: "split it" } }); // prettier-ignore
});

for (const [
  name,
  input,
  label,
  values,
] of /** @type {Array<[string, import("../../../../lib/types.js").DesignScreen, string, object]>} */ ([
  ["the 0 kept, N dropped screen", { ...screen(), dropped: DROPPED }, "OK", { noneKeptOk: true }],
  ["the found-nothing screen", screen(), "Continue", { findings: {} }],
])) {
  // prettier-ignore
  test(`#304: on ${name} Send waits for a pick; ${label} only selects, then Send sends it; ${label} waits while words are typed`, () => {
    const { container, sent, button } = drawSending(input);
    assert.equal(button("Send")?.disabled, true, "no pick: Send waits");
    act(() => {
      button(label)?.click();
    });
    assert.equal(sent.length, 0, `a click on ${label} sends nothing`);
    assert.equal(button(label)?.getAttribute("aria-pressed"), "true");
    typeInto(container.querySelector("textarea.form-input"), "x");
    assert.equal(button(label)?.disabled, true, "words typed: no OK");
    assert.equal(button("Other")?.getAttribute("aria-pressed"), "true", "words select Other");
    typeInto(container.querySelector("textarea.form-input"), "");
    act(() => {
      button(label)?.click();
    });
    button("Send")?.click();
    assert.deepEqual(sent[0]?.payload, { values });
  });
}

test("#304: Skip on a Design screen only selects; Send sends the Skip", () => {
  const { sent, button } = drawSending(SLICE_SCREEN);
  act(() => {
    button("Skip")?.click();
  });
  assert.equal(sent.length, 0);
  button("Send")?.click();
  assert.deepEqual(sent[0]?.payload, { cancelled: true });
});

test("the labels name Claude when it attacked and Codex when it did (#272)", () => {
  const claude = { ...screen("Claude claude-opus-5-6"), findings: [finding] };
  const codex = { ...screen(), findings: [finding] };
  const { container } = mount(
    <>
      <div id="claude">
        <DesignFindings approval={approval(claude)} send={() => undefined} input={claude} />
        <DesignFindings
          approval={approval(screen("Claude x"))}
          send={() => undefined}
          input={screen("Claude x")}
        />
      </div>
      <div id="codex">
        <DesignFindings approval={approval(codex)} send={() => undefined} input={codex} />
        <DesignFindings approval={approval(screen())} send={() => undefined} input={screen()} />
      </div>
    </>,
  );
  /** @param {string} id */
  const text = (id) => container.querySelector(`#${id}`)?.textContent ?? "";
  assert.match(text("claude"), /What Claude suggests/);
  assert.match(text("claude"), /Claude's own text/);
  assert.match(text("claude"), /Claude found nothing to change\./);
  assert.doesNotMatch(text("claude"), /Codex/);
  assert.match(text("codex"), /What Codex suggests/);
  assert.match(text("codex"), /Codex's own text/);
  assert.match(text("codex"), /Codex found nothing to change\./);
  assert.doesNotMatch(text("codex"), /Claude/);
});

test("#350: the upside and downside of a suggestion stand under it; a screen without them looks as before", () => {
  const draw = (/** @type {Partial<FindingsScreen["findings"][number]>} */ over) =>
    drawSending({ ...screen(), findings: [{ ...finding, ...over }] }).container;
  const pair = draw({ upside: "No data is lost.", downside: "One more step." }).querySelector(".option-trade-off"); // prettier-ignore
  assert.deepEqual(
    [...(pair?.children ?? [])].map((c) => c.textContent),
    ["Upside: No data is lost.", "Downside: One more step."],
  );
  assert.match(pair?.previousElementSibling?.textContent ?? "", /suggests/);
  assert.equal(draw({}).querySelector(".option-trade-off"), null);
});
