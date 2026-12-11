// The permission card (#158): folded from the server's message by the reducer, it draws exactly the
// buttons the message lists, all three for a message without the list (an older server), and the
// chip of the agent that asked, "main" included.
import { cleanup, mount } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { reduce } from "../../core/reducer.js";
import { initialState } from "../../core/state.js";
import PermissionCard from "./PermissionCard.jsx";

afterEach(cleanup);

/** The card's approval as the reducer folds a permission message with `extra`.
 * @param {Record<string, unknown>} extra */
function approval(extra) {
  const msg = { type: "permission", id: 1, boot: "b", toolName: "Bash", input: { command: "ls" }, agent: "main", ...extra }; // prettier-ignore
  const s = reduce(initialState(), /** @type {any} */ (msg));
  const a = s.approvals[0];
  assert.ok(a);
  return a;
}

/** The labels of the buttons and the chip text of one drawn card. @param {Record<string, unknown>} extra */
function drawn(extra) {
  const { container } = mount(<PermissionCard approval={approval(extra)} send={() => undefined} />);
  const labels = [...container.querySelectorAll(".approval-actions button")].map((b) => b.textContent); // prettier-ignore
  const chip = container.querySelector(".card-head .card-agent")?.textContent ?? null;
  cleanup();
  return { labels, chip };
}

test("the card draws the buttons the message lists, all three without a list, and the asking agent", () => {
  assert.deepEqual(drawn({ buttons: ["once", "deny"] }), { labels: ["Allow once", "Deny"], chip: "Hive" }); // prettier-ignore
  assert.deepEqual(drawn({ buttons: ["once", "always", "deny"] }).labels, ["Allow once", "Always", "Deny"]); // prettier-ignore
  assert.deepEqual(drawn({}).labels, ["Allow once", "Always", "Deny"]);
  assert.equal(drawn({ agent: "xenomoon:developer" }).chip, "Developer");
});
