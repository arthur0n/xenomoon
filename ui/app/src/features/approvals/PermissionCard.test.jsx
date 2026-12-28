// The permission card (#158): folded from the server's message by the reducer, it draws exactly the
// buttons the message lists, all three for a message without the list (an older server), and the
// chip of the agent that asked, "main" included.
import { cleanup, mount, typeInto } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { reduce } from "../../core/reducer.js";
import { initialState } from "../../core/state.js";
import { appStore } from "../../core/store.js";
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

test("the card draws the buttons the message lists, all three without a list, Other always, and the asking agent", () => {
  assert.deepEqual(drawn({ buttons: ["once", "deny"] }), { labels: ["Allow once", "Deny", "Other", "Send"], chip: "Hive" }); // prettier-ignore
  assert.deepEqual(drawn({ buttons: ["once", "always", "deny"] }).labels, ["Allow once", "Always", "Deny", "Other", "Send"]); // prettier-ignore
  assert.deepEqual(drawn({}).labels, ["Allow once", "Always", "Deny", "Other", "Send"]);
  assert.equal(drawn({ agent: "xenomoon:developer" }).chip, "Developer");
});

test("#288: Other waits for words, then answers no with the words; Allow once and Always wait while words are typed", () => {
  const a = approval({ buttons: ["once", "always", "deny"] });
  appStore.update((s) => ({ ...s, approvals: [a] }));
  /** @type {Record<string, any>[]} */ const sent = [];
  const { container } = mount(<PermissionCard approval={a} send={(m) => void sent.push(/** @type {any} */ (m))} />); // prettier-ignore
  /** @param {string} label */
  const button = (label) =>
    /** @type {HTMLButtonElement | undefined} */ ([...container.querySelectorAll(".approval-actions button")].find((b) => b.textContent === label)); // prettier-ignore
  assert.equal(button("Other")?.disabled, true, "no words: Other waits");
  typeInto(container.querySelector("input.permission-words"), " push after the review ");
  assert.equal(button("Allow once")?.disabled, true, "words typed: no yes");
  assert.equal(button("Always")?.disabled, true, "words typed: nothing remembered");
  assert.equal(button("Other")?.getAttribute("aria-pressed"), "true", "#304: words select Other");
  act(() => {
    button("Deny")?.click();
  });
  assert.equal(sent.length, 0, "#304: a click on Deny sends nothing");
  act(() => {
    button("Other")?.click();
  });
  assert.equal(button("Other")?.getAttribute("aria-pressed"), "true");
  button("Send")?.click();
  assert.deepEqual(sent[0]?.payload, { allow: false, values: { words: "push after the review" } });
  assert.match(container.querySelector(".form-other-line")?.textContent ?? "", /Other approves nothing/); // prettier-ignore
});
