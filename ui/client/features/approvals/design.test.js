// design.js (#113): the pure answer rules (isNoChange, answerKeys, missingAnswer) and the smallest
// render of each owner screen. The module loads under a minimal fake document (same approach as
// ../tasks/tasks.test.js); a click is the real onclick, and what reaches the wire is recorded.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

/** A minimal DOM node: what design.js, form.js and approvals.js touch. */
class Node {
  /** @param {string} tag */
  constructor(tag) {
    this.tagName = tag;
    /** @type {Node[]} */ this.children = [];
    this.className = "";
    this.text = "";
    this.title = "";
    this.type = "";
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.rows = 0;
    /** @type {Node | null} */ this.parent = null;
    /** @type {Record<string, string>} */ this.dataset = {};
    /** @type {(() => void) | null} */ this.onclick = null;
    /** @type {(() => void) | null} */ this.onchange = null;
    /** @type {(() => void) | null} */ this.oninput = null;
    this.style = { setProperty() {}, removeProperty() {}, display: "", color: "" };
    const cls = () => new Set(this.className.split(" ").filter(Boolean));
    const put = (/** @type {Set<string>} */ s) => {
      this.className = [...s].join(" ");
    };
    this.classList = {
      add: (/** @type {string[]} */ ...c) => {
        put(new Set([...cls(), ...c]));
      },
      remove: (/** @type {string[]} */ ...c) => {
        const s = cls();
        for (const x of c) s.delete(x);
        put(s);
      },
      contains: (/** @type {string} */ c) => cls().has(c),
    };
  }
  /** @param {...(Node | string)} xs */
  append(...xs) {
    for (const x of xs) {
      const n = typeof x === "string" ? Object.assign(new Node("#text"), { text: x }) : x;
      n.parent = this;
      this.children.push(n);
    }
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  scrollIntoView() {}
  get textContent() {
    return this.text + this.children.map((c) => c.textContent).join("");
  }
  set textContent(/** @type {string} */ v) {
    this.text = v;
    this.children = [];
  }
  /** Descendants matching a selector list of "tag" and ".class" parts. @param {string} sel @returns {Node[]} */
  querySelectorAll(sel) {
    const parts = sel.split(",").map((s) => s.trim());
    /** @type {Node[]} */ const out = [];
    const walk = (/** @type {Node} */ n) => {
      for (const c of n.children) {
        const classes = c.className.split(" ");
        if (parts.some((p) => (p[0] === "." ? classes.includes(p.slice(1)) : c.tagName === p)))
          out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  /** @param {string} sel */
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] ?? null;
  }
}

/** @type {{ document?: unknown, location?: unknown, WebSocket?: unknown }} */
const g = globalThis;
const KEYS = /** @type {const} */ (["document", "location", "WebSocket"]);
const prev = { document: g.document, location: g.location, WebSocket: g.WebSocket };
const had = {
  document: "document" in g,
  location: "location" in g,
  WebSocket: "WebSocket" in g,
};
/** Elements `$()` finds by id (chat-inner, approvals-list, the badges), made on first ask. */
/** @type {Map<string, Node>} */
const byId = new Map();
/** @param {string} id */
const byNode = (id) => {
  if (!byId.has(id)) byId.set(id, new Node("div"));
  return /** @type {Node} */ (byId.get(id));
};
g.document = {
  getElementById: byNode,
  querySelectorAll: () => [],
  createElement: (/** @type {string} */ t) => new Node(t),
};
// websocket.js reads `location` and connects at import time: a fake open socket records every
// message in `wire`; it never closes, so no network and no reconnect timer.
/** @type {object[]} */
const wire = [];
g.location = { search: "", host: "test.invalid" };
g.WebSocket = class {
  static OPEN = 1;
  readyState = 1;
  /** @param {string} s */
  send(s) {
    /** @type {unknown} */
    const msg = JSON.parse(s);
    wire.push(/** @type {object} */ (msg));
  }
};
const { isNoChange, answerKeys, missingAnswer, renderDesign, sliceBlock } =
  await import("./design.js");
after(() => {
  for (const k of KEYS) {
    if (had[k]) g[k] = prev[k];
    else delete g[k];
  }
});
beforeEach(() => {
  wire.length = 0;
});

/** @typedef {import("../../../lib/types.js").DesignScreen} DesignScreen */
/** @param {number} n */
const slice = (n) => ({ n, title: `Slice ${n}`, text: `text ${n}` });
/** @param {Array<{ n: number, title: string, text: string }>} slices @param {boolean} [loss] @returns {DesignScreen} */
const design = (slices, loss = false) => ({
  screen: "design",
  issue: 1,
  title: "T",
  lines: [
    { id: "ui", label: "UI", text: "No change" },
    { id: "notDelivered", label: "Not delivered", text: "the export" },
  ],
  slices,
  loss,
});
/** @param {string[]} ids @returns {DesignScreen} */
const findings = (ids) => ({
  screen: "findings",
  issue: 1,
  title: "T",
  findings: ids.map((id) => ({
    id,
    serious: "small",
    wrong: "w",
    happens: "h",
    suggests: "s",
    original: "o",
  })),
});

let nextId = 100;
/** Draw a screen and return its card, every node under it listed once, and a finder for a button.
 * @param {DesignScreen} input */
function draw(input) {
  const id = nextId++;
  const chat = byNode("chat-inner");
  renderDesign(/** @type {never} */ ({ type: "design", id, input }));
  const card = /** @type {Node} */ (chat.children.at(-1));
  const all = card.querySelectorAll("button, input, textarea, div, b");
  const buttons = all.filter((n) => n.tagName === "button");
  return {
    id,
    all,
    /** @param {string} label @param {number} [nth] the nth button with that label */
    click: (label, nth = 0) => {
      const b = buttons.filter((x) => x.textContent === label)[nth];
      assert.ok(b?.onclick, `no button "${label}" #${nth}`);
      b.onclick();
    },
    /** @param {string} tag */
    first: (tag) => /** @type {Node} */ (all.find((n) => n.tagName === tag)),
  };
}

void test("isNoChange: any case and padding is true, other text is false", () => {
  assert.equal(isNoChange("no change"), true);
  assert.equal(isNoChange("  No Change "), true);
  assert.equal(isNoChange("no changes needed"), false);
  assert.equal(isNoChange("none"), true);
  assert.equal(isNoChange("  NONE "), true);
  assert.equal(isNoChange("nothing changes here"), false);
});

void test("answerKeys: one slice is key 1, several are their numbers, findings are their ids", () => {
  assert.deepEqual(answerKeys(design([slice(4)])), ["1"]);
  assert.deepEqual(answerKeys(design([slice(1), slice(2), slice(3)])), ["1", "2", "3"]);
  assert.deepEqual(answerKeys(findings(["f1", "f7"])), ["f1", "f7"]);
});

void test("missingAnswer design: an unanswered slice blocks, first one first", () => {
  const two = design([slice(1), slice(2)]);
  assert.deepEqual(missingAnswer(two, {}), { kind: "slice", key: "1" });
  assert.deepEqual(missingAnswer(two, { slices: { 1: "approve" } }), { kind: "slice", key: "2" });
  assert.deepEqual(missingAnswer(two, { slices: { 1: "approve", 2: "maybe" } }), {
    kind: "slice",
    key: "2",
  });
});

void test("missingAnswer design: loss needed only when all approved; change needs its text", () => {
  const lossy = design([slice(1), slice(2)], true);
  const approved = { slices: { 1: "approve", 2: "approve" } };
  assert.deepEqual(missingAnswer(lossy, approved), { kind: "loss" });
  assert.equal(missingAnswer(lossy, { ...approved, loss: "accept" }), null);
  const changed = { slices: { 1: "approve", 2: "change" } };
  assert.deepEqual(missingAnswer(lossy, changed), { kind: "change" });
  assert.deepEqual(missingAnswer(lossy, { ...changed, change: "   " }), { kind: "change" });
  assert.equal(missingAnswer(lossy, { ...changed, change: "fix 2" }), null);
});

void test("missingAnswer findings: unanswered or invalid blocks; all answered, zero findings pass", () => {
  const two = findings(["a", "b"]);
  assert.deepEqual(missingAnswer(two, { findings: { a: "leave" } }), { kind: "finding", key: "b" });
  assert.deepEqual(missingAnswer(two, { findings: { a: "leave", b: "approve" } }), {
    kind: "finding",
    key: "b",
  });
  assert.equal(missingAnswer(two, { findings: { a: "leave", b: "change" } }), null);
  assert.equal(missingAnswer(findings([]), {}), null);
});

void test("renderDesign: submit with nothing answered sends nothing; once answered it sends one reply", () => {
  const d = draw(design([slice(1), slice(2)]));
  d.click("Submit");
  assert.equal(wire.length, 0);
  d.click("Approve", 0);
  d.click("Approve", 1);
  d.click("Submit");
  assert.deepEqual(wire, [
    { type: "reply", id: d.id, payload: { values: { slices: { 1: "approve", 2: "approve" } } } },
  ]);
});

void test("renderDesign: a shown loss must be ticked, and the tick goes out as loss accept", () => {
  const d = draw(design([slice(1), slice(2)], true));
  d.click("Approve", 0);
  d.click("Approve", 1);
  d.click("Submit");
  assert.equal(wire.length, 0);
  const box = d.first("input");
  box.checked = true;
  assert.ok(box.onchange);
  box.onchange();
  d.click("Submit");
  assert.deepEqual(wire, [
    {
      type: "reply",
      id: d.id,
      payload: { values: { slices: { 1: "approve", 2: "approve" }, loss: "accept" } },
    },
  ]);
});

void test("renderDesign: zero findings shows Continue, which sends empty findings", () => {
  const d = draw(findings([]));
  d.click("Continue");
  assert.deepEqual(wire, [{ type: "reply", id: d.id, payload: { values: { findings: {} } } }]);
});

void test("renderDesign: Skip sends cancelled without any answer", () => {
  const d = draw(findings(["a"]));
  d.click("Skip");
  assert.deepEqual(wire, [{ type: "reply", id: d.id, payload: { cancelled: true } }]);
});

void test("renderDesign: one slice shows its title and text, one approve/change pair, answer under key 1", () => {
  const one = design([
    { n: 1, title: "Remove historical records", text: "Delete records older than 30 days" },
  ]);
  const d = draw(one);
  const texts = d.all.map((n) => n.text);
  assert.ok(texts.some((t) => t.includes("Remove historical records")));
  assert.ok(texts.includes("Delete records older than 30 days"));
  const labels = d.all.filter((n) => n.tagName === "button").map((n) => n.textContent);
  assert.equal(labels.filter((l) => l === "Approve").length, 1);
  assert.equal(labels.filter((l) => l === "Change").length, 1);
  d.click("Approve");
  d.click("Submit");
  assert.deepEqual(wire, [
    { type: "reply", id: d.id, payload: { values: { slices: { 1: "approve" } } } },
  ]);
});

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
  renderDesign(/** @type {never} */ ({ type: "design", id, input: a }));
  const cardA = /** @type {Node} */ (chat.children.at(-1));
  renderDesign(/** @type {never} */ ({ type: "design", id, input: b }));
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
    { type: "reply", id: r.id, payload: { values: { slices: { 1: "approve" } } } },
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

void test("renderDesign: server text with <b> is text in the DOM, not an element", () => {
  const evil = design([{ n: 1, title: "<b>t</b>", text: "<b>bold</b>" }, slice(2)]);
  const d = draw(evil);
  const texts = d.all.map((n) => n.textContent).join("|");
  assert.ok(texts.includes("<b>bold</b>"));
  assert.equal(
    d.all.some((n) => n.tagName === "b"),
    false,
  );
});

void test("sliceBlock: a marked slice shows its mark in plain words between its text and the answer control; an unmarked one renders as before", () => {
  const control = /** @type {HTMLElement} */ (/** @type {unknown} */ (new Node("div")));
  const parts = (/** @type {Node} */ b) => b.children.map((c) => [c.className, c.textContent]);
  const plain = /** @type {Node} */ (/** @type {unknown} */ (sliceBlock(slice(2), true, control)));
  assert.deepEqual(parts(plain), [
    ["design-block-head", "2. Slice 2"],
    ["design-text", "text 2"],
    ["", ""],
  ]);
  const mark = /** @type {Node} */ (
    /** @type {unknown} */ (sliceBlock({ ...slice(2), together: [3, 4] }, true, control))
  );
  assert.deepEqual(parts(mark), [
    ["design-block-head", "2. Slice 2"],
    ["design-text", "text 2"],
    ["design-text muted", "Can be built together with slices 3 and 4."],
    ["", ""],
  ]);
});

void test("sliceBlock: of three payload slices only the marked one shows a mark; an empty together shows none", () => {
  const control = /** @type {HTMLElement} */ (/** @type {unknown} */ (new Node("div")));
  const rows = [{ ...slice(1), together: [] }, { ...slice(2), together: [3] }, slice(3)].map((s) =>
    /** @type {Node} */ (/** @type {unknown} */ (sliceBlock(s, true, control))).children.map(
      (c) => c.className,
    ),
  );
  assert.deepEqual(rows, [
    ["design-block-head", "design-text", ""],
    ["design-block-head", "design-text", "design-text muted", ""],
    ["design-block-head", "design-text", ""],
  ]);
});
