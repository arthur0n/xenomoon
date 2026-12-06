// Test support for the approvals client tests (#113, #115), not a test file itself: a minimal fake
// document, a fake open WebSocket whose sent messages land in `wire`, and design.js loaded under
// them. Importing this module installs the fakes; call `restoreGlobals` in `after` and `resetWire`
// in `beforeEach`. Same approach as ../tasks/tasks.test.js.

/** A minimal DOM node: what design.js, form.js and approvals.js touch. */
export class Node {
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
      toggle: (/** @type {string} */ c) => {
        const s = cls();
        const on = !s.has(c);
        if (on) s.add(c);
        else s.delete(c);
        put(s);
        return on;
      },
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
  /** Descendants matching a selector list of "tag", ".class" and `[data-x="y"]` parts (x one word).
   * @param {string} sel @returns {Node[]} */
  querySelectorAll(sel) {
    const parts = sel.split(",").map((s) => s.trim());
    /** @type {Node[]} */ const out = [];
    /** @param {Node} c @param {string} p */
    const hit = (c, p) => {
      const data = /^\[data-(\w+)="([^"]*)"\]$/.exec(p);
      if (data) return c.dataset[/** @type {string} */ (data[1])] === data[2];
      return p[0] === "." ? c.className.split(" ").includes(p.slice(1)) : c.tagName === p;
    };
    const walk = (/** @type {Node} */ n) => {
      for (const c of n.children) {
        if (parts.some((p) => hit(c, p))) out.push(c);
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
export const byId = new Map();
/** @param {string} id */
export const byNode = (id) => {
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
export const wire = [];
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
export const { isNoChange, answerKeys, missingAnswer, renderDesign, sliceBlock } =
  await import("./design.js");
export const { renderForm } = await import("./form.js");
export const { renderAsk, renderPermission } = await import("./approvals.js");
/** Put back the globals this module replaced (call in `after`). */
export function restoreGlobals() {
  for (const k of KEYS) {
    if (had[k]) g[k] = prev[k];
    else delete g[k];
  }
}
/** Empty the wire recorder (call in `beforeEach`). */
export function resetWire() {
  wire.length = 0;
}

/** @typedef {import("../../../lib/types.js").DesignScreen} DesignScreen */
/** @param {number} n */
export const slice = (n) => ({ n, title: `Slice ${n}`, text: `text ${n}` });
/** @param {Array<{ n: number, title: string, text: string }>} slices @param {boolean} [loss] @returns {DesignScreen} */
export const design = (slices, loss = false) => ({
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
export const findings = (ids) => ({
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
    view: "agree",
    why: "y",
  })),
});
