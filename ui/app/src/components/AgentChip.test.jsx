// AgentChip built by React DOM in happy-dom: the chip carries the agent's label and paint, and
// renders nothing for "main". Also proves `npm test` finds *.test.jsx and the loader compiles JSX.
import { cleanup, mount } from "../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import AgentChip from "./AgentChip.jsx";
import { agentColor } from "../core/agents.js";

afterEach(cleanup);

test("AgentChip shows the agent's label, painted, and nothing for main", () => {
  const { container } = mount(
    <>
      <AgentChip agent="xenomoon:developer" />
      <AgentChip agent="main" />
    </>,
  );
  const chips = container.querySelectorAll("span.card-agent");
  assert.equal(chips.length, 1);
  const chip = /** @type {HTMLSpanElement} */ (chips[0]);
  assert.equal(chip.textContent, "Developer");
  assert.equal(chip.dataset.agent, "developer");
  assert.equal(chip.style.getPropertyValue("--agent-color"), agentColor("xenomoon:developer"));
});
