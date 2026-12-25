// #272: the findings screen (Stop 2) names the Claude reviewer when it did the attack with Codex
// off, so an Opus review is visible; a Codex attack (no reviewer) shows no such line.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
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
