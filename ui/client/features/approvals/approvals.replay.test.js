// renderDesign replay (#113, #115): the same id drawn again, either the same design (a reconnect
// replay, one card kept) or a different screen (a server restart reusing small ids, the old card
// closed). Runs under the fake document of ./approvals-test-support.js.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  byNode,
  wire,
  renderDesign,
  renderForm,
  renderAsk,
  renderPermission,
  restoreGlobals,
  resetWire,
  slice,
  design,
  findings,
} from "./approvals-test-support.js";

after(restoreGlobals);
beforeEach(resetWire);

/** @typedef {import("../../../lib/types.js").DesignScreen} DesignScreen */
/** @typedef {import("./approvals-test-support.js").Node} Node */

let nextId = 100;

void test("renderDesign: a replayed design (same id) draws no second card and keeps the first one's input", () => {
  const chat = byNode("chat-inner");
  const panel = byNode("approvals-list");
  const m = { type: "design", id: nextId++, input: design([slice(1), slice(2)]) };
  renderDesign(/** @type {never} */ (m));
  const card = /** @type {Node} */ (chat.children.at(-1));
  const [chatN, panelN] = [chat.children.length, panel.children.length];
  const approve = card.querySelectorAll("button").filter((b) => b.textContent === "Approve")[0];
  approve?.onclick?.();
  const box = /** @type {Node} */ (card.querySelector("textarea"));
  box.value = "typed";
  renderDesign(/** @type {never} */ (m));
  assert.equal(chat.children.length, chatN);
  assert.equal(panel.children.length, panelN);
  assert.equal(chat.children.at(-1), card);
  assert.ok(approve?.classList.contains("primary"));
  assert.equal(box.value, "typed");
  renderDesign(/** @type {never} */ ({ ...m, id: nextId++ }));
  assert.equal(chat.children.length, chatN + 1);
  assert.equal(panel.children.length, panelN + 1);
});

/** Draw `a`, then `b` under the SAME id (a server restart reuses small ids), and return both cards.
 * @param {DesignScreen} a @param {DesignScreen} b */
function replaceSameId(a, b) {
  const chat = byNode("chat-inner");
  const panel = byNode("approvals-list");
  const id = nextId++;
  const [chat0, panel0] = [chat.children.length, panel.children.length];
  renderDesign(/** @type {never} */ ({ type: "design", id, boot: "boot-1", input: a }));
  const cardA = /** @type {Node} */ (chat.children.at(-1));
  renderDesign(/** @type {never} */ ({ type: "design", id, boot: "boot-1", input: b }));
  const mine = chat.children.slice(chat0);
  const active = mine.filter((c) => !c.classList.contains("resolved"));
  return { id, chat0, panel0, chat, panel, cardA, mine, active };
}

void test("renderDesign: a different design under a pending id closes the old card and draws the new one", () => {
  const a = design([{ n: 1, title: "Title A", text: "Text A" }]);
  const b = design([{ n: 1, title: "Title B", text: "Text B" }]);
  const r = replaceSameId(a, b);
  assert.equal(wire.length, 0, "nothing is sent when A is replaced");
  assert.equal(r.active.length, 1, "exactly one active card");
  const cardB = /** @type {Node} */ (r.active[0]);
  assert.notEqual(cardB, r.cardA);
  assert.ok(cardB.textContent.includes("Title B"));
  assert.ok(cardB.textContent.includes("Text B"));
  assert.equal(cardB.textContent.includes("Title A"), false);
  assert.ok(r.cardA.classList.contains("resolved"));
  assert.ok(r.cardA.querySelectorAll("button").every((x) => x.disabled));
  assert.equal(
    r.cardA.querySelector(".approval-resolved")?.textContent,
    "Replaced by a newer screen",
  );
  assert.equal(r.panel.children.length, r.panel0 + 1, "only B's side-panel entry stays");
  const btn = (/** @type {string} */ label) =>
    cardB.querySelectorAll("button").find((x) => x.textContent === label);
  btn("Approve")?.onclick?.();
  btn("Submit")?.onclick?.();
  assert.deepEqual(wire, [
    { type: "reply", id: r.id, boot: "boot-1", payload: { values: { slices: { 1: "approve" } } } },
  ]);
});

void test("renderDesign: a findings screen under the id of a pending design screen replaces it", () => {
  const r = replaceSameId(design([slice(1)]), findings(["f9"]));
  assert.equal(wire.length, 0);
  assert.equal(r.active.length, 1);
  const cardB = /** @type {Node} */ (r.active[0]);
  assert.ok(cardB.textContent.includes("What is wrong"));
  assert.ok(r.cardA.classList.contains("resolved"));
  assert.ok(r.cardA.querySelectorAll("button").every((x) => x.disabled));
  assert.equal(r.panel.children.length, r.panel0 + 1);
});

// The reconnect rule for every card kind (#115): the server replays each pending request with its
// id and `boot` mark. The same message again keeps the card as the user left it; the same id under
// another `boot` is a new request after a restart, and the old card is closed without a reply.
/** @param {Node} card @param {string} label */
const button = (card, label) =>
  card.querySelectorAll("button").find((b) => b.textContent === label);
/** @param {string} id @returns {Node} */
const last = (id) => /** @type {Node} */ (byNode(id).children.at(-1));

const KINDS = /** @type {const} */ ([
  {
    name: "form",
    render: renderForm,
    msg: (/** @type {number} */ id, /** @type {string} */ boot) => ({
      type: "form",
      id,
      boot,
      input: { title: "F", fields: [{ id: "name", type: "text", label: "Name" }] },
    }),
    touch: (/** @type {Node} */ card) => {
      /** @type {Node} */ (card.querySelector("input")).value = "typed";
    },
    isKept: (/** @type {Node} */ card) => card.querySelector("input")?.value === "typed",
    submit: "Submit",
    reply: (/** @type {number} */ id, /** @type {string} */ boot) => ({
      type: "reply",
      id,
      boot,
      payload: { values: { name: "typed" } },
    }),
  },
  {
    name: "ask",
    render: renderAsk,
    msg: (/** @type {number} */ id, /** @type {string} */ boot) => ({
      type: "ask",
      id,
      boot,
      input: { questions: [{ question: "Q?", options: ["A", "B"] }] },
    }),
    touch: (/** @type {Node} */ card) => {
      button(card, "B")?.onclick?.();
    },
    isKept: (/** @type {Node} */ card) => !!button(card, "B")?.classList.contains("primary"),
    submit: "Answer",
    reply: (/** @type {number} */ id, /** @type {string} */ boot) => ({
      type: "reply",
      id,
      boot,
      payload: { answers: { "Q?": "B" } },
    }),
  },
]);

for (const k of KINDS) {
  void test(`${k.name}: the same message twice leaves one card, with what the user did, and Submit sends it`, () => {
    const chat = byNode("chat-inner");
    const id = nextId++;
    const m = k.msg(id, "boot-1");
    k.render(/** @type {never} */ (m));
    const card = /** @type {Node} */ (chat.children.at(-1));
    const n = chat.children.length;
    k.touch(card);
    k.render(/** @type {never} */ (m));
    assert.equal(chat.children.length, n, "no second card");
    assert.equal(chat.children.at(-1), card);
    assert.ok(k.isKept(card), "what was typed or picked is still there");
    button(card, k.submit)?.onclick?.();
    assert.deepEqual(wire, [k.reply(id, "boot-1")]);
  });

  void test(`${k.name}: the same id under another boot closes the old card and draws a new empty one`, () => {
    const chat = byNode("chat-inner");
    const id = nextId++;
    k.render(/** @type {never} */ (k.msg(id, "boot-1")));
    const old = /** @type {Node} */ (chat.children.at(-1));
    k.touch(old);
    k.render(/** @type {never} */ (k.msg(id, "boot-2")));
    const fresh = /** @type {Node} */ (chat.children.at(-1));
    assert.notEqual(fresh, old);
    assert.ok(old.classList.contains("resolved"));
    assert.equal(
      old.querySelector(".approval-resolved")?.textContent,
      "Replaced by a newer screen",
    );
    assert.ok(old.querySelectorAll("button").every((b) => b.disabled));
    assert.equal(fresh.classList.contains("resolved"), false);
    assert.equal(k.isKept(fresh), false, "the new card is empty");
    assert.equal(wire.length, 0, "nothing is sent for the closed card");
    k.touch(fresh);
    button(fresh, k.submit)?.onclick?.();
    assert.deepEqual(wire, [k.reply(id, "boot-2")], "the answer names the new card's boot");
  });
}

void test("permission: the same message twice leaves one card in chat and one in the panel", () => {
  const chat = byNode("chat-inner");
  const panel = byNode("approvals-list");
  const m = { type: "permission", id: nextId++, boot: "boot-1", toolName: "Bash", input: {} };
  renderPermission(/** @type {never} */ (m));
  const [n, p] = [chat.children.length, panel.children.length];
  const card = last("chat-inner");
  renderPermission(/** @type {never} */ (m));
  assert.equal(chat.children.length, n);
  assert.equal(panel.children.length, p);
  assert.equal(chat.children.at(-1), card);
  assert.equal(card.classList.contains("resolved"), false);
  button(card, "Allow once")?.onclick?.();
  assert.deepEqual(wire, [{ type: "reply", id: m.id, boot: "boot-1", payload: { allow: true } }]);
});

void test("permission: the same id under another boot closes the old card and draws a new live one", () => {
  const chat = byNode("chat-inner");
  const panel = byNode("approvals-list");
  const id = nextId++;
  const m = (/** @type {string} */ boot) => ({
    type: "permission",
    id,
    boot,
    toolName: "Bash",
    input: {},
  });
  renderPermission(/** @type {never} */ (m("boot-1")));
  const old = last("chat-inner");
  const p = panel.children.length;
  renderPermission(/** @type {never} */ (m("boot-2")));
  const fresh = last("chat-inner");
  assert.notEqual(fresh, old);
  assert.equal(old.querySelector(".approval-resolved")?.textContent, "Replaced by a newer screen");
  assert.equal(fresh.classList.contains("resolved"), false);
  assert.equal(panel.children.length, p, "old panel entry gone, new one added");
  assert.equal(wire.length, 0);
  assert.equal(chat.children.at(-1), fresh);
  button(fresh, "Deny")?.onclick?.();
  assert.deepEqual(wire, [{ type: "reply", id, boot: "boot-2", payload: { allow: false } }]);
});

void test("design: a replayed zero-findings screen (the mountCard path) is kept, not drawn twice", () => {
  const chat = byNode("chat-inner");
  const m = { type: "design", id: nextId++, boot: "boot-1", input: findings([]) };
  renderDesign(/** @type {never} */ (m));
  const card = last("chat-inner");
  const n = chat.children.length;
  assert.ok(card.textContent.includes("Codex found nothing to change."));
  renderDesign(/** @type {never} */ (m));
  assert.equal(chat.children.length, n);
  assert.equal(chat.children.at(-1), card);
  assert.equal(card.classList.contains("resolved"), false);
});

// #115: every reply sender sends the boot of the card it answers, so an answer queued on a card
// of an earlier server run cannot resolve a new request under the same id. Each card gets its own
// boot; the reply must name that one.
void test("every reply sender (permission x3, ask, form x2, design x2) carries its card's boot", () => {
  const fire = (/** @type {(m: never) => void} */ render, /** @type {object} */ m, label = "") => {
    const id = nextId++;
    render(/** @type {never} */ ({ ...m, id, boot: `b${id}` }));
    if (label) button(last("chat-inner"), label)?.onclick?.();
    return `b${id}`;
  };
  const perm = { type: "permission", toolName: "Bash", input: {} };
  const ask = { type: "ask", input: { questions: [{ question: "Q?", options: ["A"] }] } };
  const form = { type: "form", input: { title: "F", fields: [] } };
  const want = [
    fire(renderPermission, perm, "Allow once"),
    fire(renderPermission, perm, "Always"),
    fire(renderPermission, perm, "Deny"),
    fire(renderAsk, ask, "Answer"),
    fire(renderForm, form, "Submit"),
    fire(renderForm, form, "Skip"),
    fire(renderDesign, { type: "design", input: findings([]) }, "Continue"),
    fire(renderDesign, { type: "design", input: findings([]) }, "Skip"),
  ];
  assert.deepEqual(
    wire.map((w) => /** @type {{ boot?: string }} */ (w).boot),
    want,
  );
});
