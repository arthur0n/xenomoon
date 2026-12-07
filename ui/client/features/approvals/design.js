// The fixed-shape Design screen (issue #113): the owner approves a technical Design, or answers
// Codex's findings on it, on a card the browser draws from a `design` server message. Same
// lifecycle as the form card (./form.js): card in chat, mini in panel, one reply. All server text
// goes into the DOM through textContent (el's third argument), never as HTML.
import { el } from "../../core/dom.js";
import { admitCard, reply, settle } from "./approvals.js";
import { mountCard } from "./form.js";
import { togetherOf, togetherWords } from "../../../lib/issue-texts.js";

/** @typedef {import("../../../lib/types.js").DesignScreen} DesignScreen */
/** @typedef {import("../../../lib/types.js").DesignAnswer} DesignAnswer */
/** The answer as the card holds it while the owner fills it in (any subset of DesignAnswer).
 * @typedef {{ slices?: Record<string, string>, findings?: Record<string, string>, loss?: string, change?: string, noneKeptOk?: true }} DraftAnswer */
/** What blocks a submit: an unanswered slice or finding (by its answer key), the loss box, or the
 * "What to change" text.
 * @typedef {{ kind: "slice" | "finding", key: string } | { kind: "loss" } | { kind: "change" }} Missing */

/** A line whose text says nothing changes ("no change", or "none" on the not-delivered line) is
 * drawn muted. @param {string} text */
export const isNoChange = (text) => {
  const t = String(text ?? "")
    .trim()
    .toLowerCase();
  return t === "no change" || t === "none";
};

/** The answer keys the screen asks for, in order: one per finding id; one per slice number when
 * there is more than one slice, else the single key "1" for the whole design.
 * @param {DesignScreen} input @returns {string[]} */
export function answerKeys(input) {
  if (input.screen === "findings") return (input.findings ?? []).map((f) => f.id);
  const slices = input.slices ?? [];
  return slices.length > 1 ? slices.map((s) => String(s.n)) : ["1"];
}

const ALLOWED = { slice: ["approve", "change"], finding: ["change", "leave"] };

/** The first thing missing before a submit may go, or null when it may.
 * @param {DesignScreen} input @param {DraftAnswer} values @returns {Missing | null} */
export function missingAnswer(input, values) {
  const kind = input.screen === "findings" ? "finding" : "slice";
  const answers = (kind === "finding" ? values.findings : values.slices) ?? {};
  for (const key of answerKeys(input)) {
    if (!ALLOWED[kind].includes(answers[key] ?? "")) return { kind, key };
  }
  if (input.screen === "findings") return null;
  const anyChange = Object.values(answers).includes("change");
  if (input.loss && !anyChange && values.loss !== "accept") return { kind: "loss" };
  if (anyChange && !String(values.change ?? "").trim()) return { kind: "change" };
  return null;
}

/** A pair of answer buttons; the picked one is "primary", like the form's select options. `set`
 * picks a value from outside (a group button) exactly as a click on its button would.
 * @param {Array<[string, string]>} options - [value, label] @param {(v: string) => void} onPick
 * @returns {{ row: HTMLElement, set: (v: string) => void }} */
function choice(options, onPick) {
  const row = el("div", "form-options design-choice");
  /** @type {Map<string, HTMLElement>} */
  const buttons = new Map();
  /** @param {string} value */
  const set = (value) => {
    const b = buttons.get(value);
    if (!b) return;
    buttons.forEach((x) => {
      x.classList.remove("primary");
    });
    b.classList.add("primary");
    onPick(value);
  };
  options.forEach(([value, label]) => {
    const b = el("button", "btn", label);
    b.onclick = () => {
      set(value);
    };
    buttons.set(value, b);
    row.append(b);
  });
  return { row, set };
}

/** @param {string} label @param {string} text */
function labelled(label, text) {
  const row = el("div", "design-row");
  row.append(el("div", "design-label", label), el("div", "design-text", text));
  return row;
}

/** One slice block: its title (numbered when there are `many`), its text, its `together` mark in
 * the words of the Design comment when it has one, then the answer control. No slice is the bare
 * heading "The whole design".
 * @param {{ n: number, title: string, text: string, together?: number[] } | null} s
 * @param {boolean} many @param {HTMLElement} control */
export function sliceBlock(s, many, control) {
  const block = el("div", "design-block");
  if (s) {
    block.append(el("div", "design-block-head", many ? `${s.n}. ${s.title}` : s.title));
    block.append(el("div", "design-text", s.text));
    const mark = togetherWords(togetherOf(s));
    if (mark) block.append(el("div", "design-text muted", mark));
  } else block.append(el("div", "design-block-head", "The whole design"));
  block.append(control);
  return block;
}

/** Screen "design": the eight lines, the slice blocks (or one pair for the whole design), the
 * loss block. Fills `blocks` with the element to mark per answer key and "loss".
 * @param {Extract<DesignScreen, { screen: "design" }>} input @param {HTMLElement} body
 * @param {DraftAnswer} draft @param {Map<string, HTMLElement>} blocks @param {() => void} changed */
function drawDesign(input, body, draft, blocks, changed) {
  const answers = /** @type {Record<string, string>} */ (draft.slices = {});
  const lines = el("div", "design-lines");
  (input.lines ?? []).forEach((l) => {
    const row = labelled(l.label, l.text);
    if (isNoChange(l.text)) row.classList.add("muted");
    lines.append(row);
  });
  body.append(lines);
  const opts = /** @type {Array<[string, string]>} */ ([
    ["approve", "Approve"],
    ["change", "Change"],
  ]);
  const slices = input.slices ?? [];
  const many = slices.length > 1;
  // One slice: its title and text are still shown (the owner approves what he reads), with one
  // control for the whole design under key "1"; no slice at all keeps the bare heading.
  (many ? slices : [slices[0] ?? null]).forEach((s) => {
    const key = many && s ? String(s.n) : "1";
    const block = sliceBlock(
      s,
      many,
      choice(opts, (v) => {
        answers[key] = v;
        block.classList.remove("invalid");
        changed();
      }).row,
    );
    blocks.set(`a:${key}`, block);
    body.append(block);
  });
  if (!input.loss) return;
  const lossLine = (input.lines ?? []).find((l) => l.id === "notDelivered");
  const block = el("div", "design-block design-loss");
  block.append(el("div", "design-block-head", "Not delivered"));
  block.append(el("div", "design-text", lossLine?.text ?? ""));
  const lab = el("label", "form-check");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.onchange = () => {
    if (box.checked) draft.loss = "accept";
    else delete draft.loss;
    block.classList.remove("invalid");
  };
  lab.append(box, "I accept that this is not delivered");
  block.append(lab);
  blocks.set("loss", block);
  body.append(block);
}

const SERIOUS = ["must fix", "should fix", "small"];

/** The agent's view of a finding, drawn under it ("Agent: agrees — why"); null on an old screen
 * input that carries no view. @param {{ view?: string, why?: string }} f */
function viewLine(f) {
  if (f.view !== "agree" && f.view !== "disagree") return null;
  const verb = f.view === "agree" ? "agrees" : "disagrees";
  const line = el("div", "design-view", `Agent: ${verb} — ${f.why ?? ""}`);
  line.dataset.view = f.view;
  return line;
}

/** The group buttons above the findings: per seriousness present, in SERIOUS order, "Change all
 * <s>" and "Leave all <s>", each setting every finding of that seriousness through its own choice.
 * Nothing is sent. @param {Map<string, Array<(v: string) => void>>} setters - per seriousness */
function groupRow(setters) {
  const row = el("div", "form-options design-groups");
  const words = /** @type {Array<[string, string]>} */ ([
    ["change", "Change"],
    ["leave", "Leave"],
  ]);
  SERIOUS.filter((s) => setters.has(s)).forEach((s) => {
    words.forEach(([value, word]) => {
      const b = el("button", "btn ghost", `${word} all ${s}`);
      b.onclick = () => {
        (setters.get(s) ?? []).forEach((pick) => {
          pick(value);
        });
      };
      row.append(b);
    });
  });
  return row;
}

/** The dropped findings behind a toggle: the summary `head`, then one line per drop with who
 * dropped it and why. @param {string} head
 * @param {Array<{ id: string, by: string, why: string }>} dropped */
function droppedFold(head, dropped) {
  const fold = document.createElement("details");
  fold.className = "design-dropped";
  fold.append(el("summary", "", head));
  dropped.forEach((d) => {
    fold.append(el("div", "design-text", `${d.id} — dropped by the ${d.by}: ${d.why}`));
  });
  return fold;
}

/** Screen "findings": the group buttons, then one block per kept finding, in the order given, then
 * one "N dropped" line with the reasons behind a toggle when any was dropped.
 * @param {Extract<DesignScreen, { screen: "findings" }>} input @param {HTMLElement} body
 * @param {DraftAnswer} draft @param {Map<string, HTMLElement>} blocks */
function drawFindings(input, body, draft, blocks) {
  const answers = /** @type {Record<string, string>} */ (draft.findings = {});
  const opts = /** @type {Array<[string, string]>} */ ([
    ["change", "Change the design"],
    ["leave", "Leave it"],
  ]);
  /** @type {Map<string, Array<(v: string) => void>>} */
  const setters = new Map();
  /** @type {HTMLElement[]} */
  const drawn = [];
  (input.findings ?? []).forEach((f) => {
    const block = el("div", "design-block");
    const badge = el("span", "design-badge", f.serious);
    badge.dataset.serious = f.serious;
    block.append(badge);
    block.append(labelled("What is wrong", f.wrong));
    block.append(labelled("What would happen", f.happens));
    block.append(labelled("What Codex suggests", f.suggests));
    const view = viewLine(f);
    if (view) block.append(view);
    const fold = document.createElement("details");
    fold.className = "design-original";
    fold.append(el("summary", "", "Codex's own text"), el("div", "design-text", f.original));
    block.append(fold);
    const pick = choice(opts, (v) => {
      answers[f.id] = v;
      block.classList.remove("invalid");
    });
    setters.set(f.serious, [...(setters.get(f.serious) ?? []), pick.set]);
    block.append(pick.row);
    blocks.set(`a:${f.id}`, block);
    drawn.push(block);
  });
  body.append(groupRow(setters), ...drawn);
  const dropped = input.dropped ?? [];
  if (dropped.length) body.append(droppedFold(`${dropped.length} dropped`, dropped));
}

/** @param {number} id @param {string} label @param {() => DraftAnswer | null} values */
function actionsRow(id, label, values) {
  const actions = el("div", "approval-actions");
  const submit = el("button", "btn primary", label);
  submit.onclick = () => {
    const v = values();
    if (!v) return; // refused: nothing is sent
    reply(id, { values: v });
    settle(id, "✓ Submitted");
  };
  const skip = el("button", "btn ghost", "Skip");
  skip.onclick = () => {
    reply(id, { cancelled: true });
    settle(id, "✕ Skipped", true);
  };
  actions.append(submit, skip);
  return actions;
}

/** @param {import("../../../lib/types.js").DesignMsg} m */
export function renderDesign(m) {
  if (admitCard(m)) draw(m); // the reconnect rule lives once, in ./approvals.js admitCard
}

/** @param {import("../../../lib/types.js").DesignMsg} m */
function draw(m) {
  const input = m.input;
  const title = `#${input.issue} · ${input.title}`;
  const body = el("div", "approval-body design");
  const dropped = input.screen === "findings" ? (input.dropped ?? []) : [];
  if (input.screen === "findings" && !(input.findings ?? []).length && dropped.length) {
    // Nothing kept: one short screen, the reasons one click away, one OK (Skip saves nothing).
    body.append(droppedFold(`0 kept, ${dropped.length} dropped`, dropped));
    body.append(actionsRow(m.id, "OK", () => ({ noneKeptOk: true })));
    mountCard(m, title, title, body);
    return;
  }
  if (input.screen === "findings" && !(input.findings ?? []).length) {
    body.append(el("div", "form-desc", "Codex found nothing to change."));
    body.append(actionsRow(m.id, "Continue", () => ({ findings: {} })));
    mountCard(m, title, title, body);
    return;
  }
  /** @type {DraftAnswer} */
  const draft = {};
  /** @type {Map<string, HTMLElement>} */
  const blocks = new Map();
  const wrap = el("div", "form-field");
  const lab = el("label", "form-label", "What to change");
  const req = el("span", "req", " *");
  req.hidden = true;
  lab.append(req);
  const text = document.createElement("textarea");
  text.className = "form-input";
  text.rows = 3;
  text.oninput = () => {
    wrap.classList.remove("invalid");
  };
  wrap.append(lab, text);
  const changed = () => {
    req.hidden = !Object.values(draft.slices ?? {}).includes("change");
  };
  if (input.screen === "findings") drawFindings(input, body, draft, blocks);
  else drawDesign(input, body, draft, blocks, changed);
  body.append(wrap);
  blocks.set("change", wrap);
  const read = () => {
    const change = text.value.trim();
    if (change) draft.change = change;
    else delete draft.change;
    const miss = missingAnswer(input, draft);
    if (!miss) return draft;
    const mark = blocks.get("key" in miss ? `a:${miss.key}` : miss.kind);
    mark?.classList.add("invalid");
    mark?.scrollIntoView({ behavior: "smooth", block: "center" });
    return null;
  };
  body.append(actionsRow(m.id, "Submit", read));
  mountCard(m, title, title, body);
}
