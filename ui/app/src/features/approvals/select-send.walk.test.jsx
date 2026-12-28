// #304 walk: every main-view answer card as the page draws it. A click on a button only selects it
// (nothing is sent) and Send sends what that button sent before; a refused answer opens the card
// again with its pick and words kept; a board re-ask drops the pick. The task board's row
// (TaskAnswer.jsx) still sends on one click.
import { cleanup, mount, typeInto } from "../../core/test-dom.js";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { act } from "react";
import { foldReplyResult } from "../../core/card-reply.js";
import { reduce } from "../../core/reducer.js";
import { initialState } from "../../core/state.js";
import { appStore, useStore } from "../../core/store.js";
import ApprovalCard from "./ApprovalCard.jsx";
import ApprovalMinis from "./ApprovalMinis.jsx";
import BoardAskCard from "./BoardAskCard.jsx";
import TaskAnswer from "../tasks/TaskAnswer.jsx";
import { NEXT_STATUS, TICK } from "../tasks/task-rules.js";
import { rowView } from "../tasks/tasks-view.js";

afterEach(cleanup);

/** @typedef {import("../../core/state.js").Approval} Approval */

/** The card with `cardKey` as the store holds it now, so sending and refusals redraw it.
 * @param {{ cardKey: string, send: (m: object) => void }} props */
function Live({ cardKey, send }) {
  const a = useStore((s) => s.approvals.find((x) => x.key === cardKey));
  return a ? <ApprovalCard approval={a} send={send} /> : null;
}

/** Put the card the reducer makes of `msg` (or `approval` as given) in the store and draw it.
 * @param {{ msg?: Record<string, unknown>, approval?: Approval, mini?: boolean }} c */
function draw({ msg, approval, mini = false }) {
  const s = msg ? reduce(initialState(), /** @type {any} */ (msg)) : { ...initialState(), approvals: [/** @type {Approval} */ (approval)] }; // prettier-ignore
  appStore.update(() => s);
  const a = s.approvals[0];
  assert.ok(a);
  /** @type {Record<string, any>[]} */ const sent = [];
  const send = (/** @type {object} */ m) => void sent.push(/** @type {any} */ (m));
  const { container } = mount(mini ? <ApprovalMinis send={send} /> : <Live cardKey={a.key} send={send} />); // prettier-ignore
  /** @param {string} label */
  const button = (label) =>
    /** @type {HTMLButtonElement | undefined} */ ([...container.querySelectorAll("button")].find((b) => b.textContent === label)); // prettier-ignore
  /** @param {string} label */
  const click = (label) => {
    const b = button(label);
    assert.ok(b, `no button ${label}`);
    act(() => {
      b.click();
    });
  };
  return { container, sent, button, click, approval: a };
}

const PERMISSION = { type: "permission", id: 3, boot: "b", toolName: "Bash", input: { command: "ls" }, agent: "main", buttons: ["once", "always", "deny"] }; // prettier-ignore
const PASS = { type: "permission", id: 4, boot: "b", toolName: "mcp__ui__pass", input: { title: "Run once", command: "git status", cwd: "/p", refusal: "r" }, agent: "main", buttons: ["once", "deny"] }; // prettier-ignore
const ASK = { type: "ask", id: 1, boot: "b", agent: "main", input: { questions: [{ question: "Colour?", options: ["Gold", "Bronze"], multiSelect: false }] } }; // prettier-ignore
const FORM = { type: "form", id: 2, boot: "b", agent: "main", input: { title: "T", description: "d", fields: [{ id: "c", label: "C", type: "select", options: [{ label: "Gold" }] }] } }; // prettier-ignore
const DESIGN = /** @type {Approval} */ ({ id: 5, key: "b#5#1", kind: "design", boot: "b", replay: "{}", design: { screen: "design", issue: 1, title: "D", lines: [], slices: [{ n: 1, title: "One", text: "t" }], loss: false } }); // prettier-ignore

/** @type {Array<[string, Parameters<typeof draw>[0], string, object]>} */
const CASES = [
  ["the ask card", { msg: ASK }, "Gold", { answers: { "Colour?": "Gold" } }],
  ["the form card", { msg: FORM }, "Skip", { cancelled: true }],
  ["the Design card", { approval: DESIGN }, "Skip", { cancelled: true }],
  ["the permission card", { msg: PERMISSION }, "Always", { allow: true, always: true }],
  ["the right-panel permission box", { msg: PERMISSION, mini: true }, "Deny", { allow: false }],
  ["the command card", { msg: PASS }, "Run once", { allow: true }],
];

for (const [name, card, label, payload] of CASES) {
  test(`${name}: a click on ${label} sends nothing; Send sends what it sent before`, () => {
    const d = draw(card);
    d.click(label);
    assert.equal(d.sent.length, 0, "a click only selects");
    assert.equal(d.button(label)?.getAttribute("aria-pressed"), "true");
    d.click("Send");
    assert.deepEqual(
      d.sent.map((m) => /** @type {unknown} */ (m.payload)),
      [payload],
    );
  });
}

test("every send button on the cards says Send, and no other button is primary", () => {
  for (const card of CASES.map((c) => c[1])) {
    const d = draw(card);
    const primary = [...d.container.querySelectorAll(".btn.primary")].map((b) => b.textContent);
    assert.deepEqual(primary, ["Send"]);
    cleanup();
  }
});

test("a refused answer opens the card again with its pick and words kept", () => {
  const d = draw({ msg: PASS });
  typeInto(d.container.querySelector("textarea.pass-words"), "run the tests first");
  d.click("Send");
  assert.deepEqual(d.sent[0]?.payload, { allow: false, values: { words: "run the tests first" } });
  assert.equal(d.button("Send")?.disabled, true, "sending: locked");
  act(() => {
    appStore.update((s) => foldReplyResult(s, { id: 4, applied: false, reason: "too long" })); // prettier-ignore
  });
  const box = /** @type {HTMLTextAreaElement | null} */ (d.container.querySelector("textarea.pass-words")); // prettier-ignore
  assert.equal(box?.value, "run the tests first");
  assert.equal(d.button("Other")?.getAttribute("aria-pressed"), "true");
  assert.equal(d.button("Send")?.disabled, false);
});

const BOARD = /** @type {import("../../../../lib/types.js").Task} */ ({ id: "t1", title: "Go?", owner: "user", status: "pending", kind: "question", created: "now", options: [{ label: "Yes", meaning: "go" }, { label: "No", meaning: "stop" }] }); // prettier-ignore

test("the board question in the chat: a click selects, Send sends; a refusal keeps the words; a re-ask drops the pick", () => {
  /** @type {object[]} */ const sent = [];
  const send = (/** @type {object} */ m) => void sent.push(m);
  const { container, rerender } = mount(<BoardAskCard task={BOARD} send={send} />);
  const button = (/** @type {string} */ label) => /** @type {HTMLButtonElement} */ ([...container.querySelectorAll("button")].find((b) => b.textContent === label)); // prettier-ignore
  typeInto(container.querySelector("input.cmd"), "later");
  act(() => {
    button("Send").click();
  });
  assert.deepEqual(sent, [{ type: "task_update", op: "update", id: "t1", answer: "later", typed: true }]); // prettier-ignore
  rerender(<BoardAskCard task={BOARD} send={send} refusals={1} />);
  assert.equal(/** @type {HTMLInputElement} */ (container.querySelector("input.cmd")).value, "later"); // prettier-ignore
  assert.equal(button("Other").getAttribute("aria-pressed"), "true");
  typeInto(container.querySelector("input.cmd"), "");
  act(() => {
    button("Yes").click();
  });
  assert.equal(sent.length, 1, "a click only selects");
  assert.equal(button("Yes").getAttribute("aria-pressed"), "true");
  rerender(<BoardAskCard task={{ ...BOARD, options: [{ label: "Yes", meaning: "go now" }] }} send={send} refusals={1} />); // prettier-ignore
  assert.equal(button("Yes").getAttribute("aria-pressed"), "false", "a re-ask drops the pick");
});

test("the task board row still sends on one click", () => {
  const question = rowView(BOARD, TICK, NEXT_STATUS).question;
  assert.ok(question);
  /** @type {[string, boolean][]} */ const sent = [];
  const { container } = mount(<TaskAnswer question={question} onAnswer={(text, typed) => void sent.push([text, typed])} />); // prettier-ignore
  const yes = [...container.querySelectorAll("button")].find((b) => b.textContent === "Yes");
  act(() => {
    yes?.click();
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.[0], "Yes");
});
