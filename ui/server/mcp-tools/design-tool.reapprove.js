// The Design screen over an approved Design (#292), split from design-tool.js (line cap): the
// rewrite is compared with the approval (design-record.compare.js); an unchanged slice is folded
// as approved and not asked; when no slice is asked, one answer covers the changed lines; when
// nothing changed, no screen is shown and the approval is renewed. The first showing asks all.
import { DESIGN_LINES, isLoss } from "../features/tasks/design-record.js";
import { compareDesign, sliceContent } from "../features/tasks/design-record.compare.js";

/** @typedef {import("../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../lib/types.js").DesignScreen} DesignScreen */
/** @typedef {import("../../lib/types.js").SliceContent} SliceContent */
/** @typedef {import("../../lib/types.js").Reply} Reply */
/** @typedef {import("../features/tasks/design-record.js").Design} Design */
/** @typedef {import("../features/tasks/design-record.js").DesignAnswer} DesignAnswer */
/** What a showing asks. `slices`: the answer keys asked; `lines`: one answer for the changed lines
 * (no slice asked, something changed); `renew`: nothing changed, no screen; `lossKept`: the
 * approved loss is unchanged, so its acceptance stands; `again`: a re-showing of an approved Design.
 * @typedef {{ slices: string[], lines: boolean, renew: boolean, lossKept: boolean, again: boolean }} Ask */
/** The owner's checked answer: refused, a change (what he asked to change and the slices he
 * approved, with their content), or the whole answer approve() takes.
 * @typedef {{ refused: true } | { change: string, part: SliceContent[] } | { answer: DesignAnswer }} Read */

/**
 * True when `given` answers every id with a string exactly one of `allowed`, and names no other
 * id. Anything else (an array, a number) is no answer.
 * @param {unknown} given @param {string[]} ids @param {string[]} allowed */
export function answersExactly(given, ids, allowed) {
  if (!given || typeof given !== "object" || Array.isArray(given)) return false;
  const map = /** @type {Record<string, unknown>} */ (given);
  const keys = Object.keys(map);
  return (
    keys.length === ids.length &&
    ids.every((id) => {
      const v = map[id];
      return Object.hasOwn(map, id) && typeof v === "string" && allowed.includes(v);
    })
  );
}

/** A time as milliseconds, or NaN. @param {unknown} t */
const ms = (t) => (typeof t === "string" ? new Date(t).getTime() : NaN);

/** Whether the owner answered Other on the findings after the last approval (#288): his words
 * wait for a real answer, so nothing is renewed in silence. @param {FlowState} flow */
const otherOpen = (flow) => {
  const at = flow.attack?.otherAt;
  return !!at && !(ms(at) < ms(flow.design?.approvedAt));
};

/**
 * The Design screen of `design` over `flow`, and what it asks. With no approved Design on the
 * flow every slice is asked, as before; else only the slices that differ from the approval.
 * @param {FlowState} flow @param {Design} design @param {{ issue: string, title: string }} head
 * @returns {{ input: DesignScreen & { screen: "design" }, ask: Ask }} */
export function designScreen(flow, design, { issue, title }) {
  const slices = design.slices.map(sliceContent);
  const input = {
    screen: /** @type {const} */ ("design"),
    issue,
    title,
    lines: DESIGN_LINES.map(({ id, label }) => ({ id, label, text: design.lines[id] })),
    slices,
    loss: isLoss(design.lines.notDelivered),
    ...(design.keep ? { keep: design.keep.map((k) => ({ ...k })) } : {}),
  };
  const old = flow.design;
  if (!old) {
    const ask = { slices: slices.map((s) => String(s.n)), lines: false, renew: false };
    return { input, ask: { ...ask, lossKept: false, again: false } };
  }
  const diff = compareDesign(old, flow.partApproved, design);
  const lossKept = !diff.lines.includes("notDelivered") && old.lossAccepted === true;
  const asked = slices.filter((_, i) => !diff.approved[i]).map((s) => String(s.n));
  const { lines, keep, removed, removedKeep } = diff;
  // After Other on the findings an unchanged Design is still shown, for his real answer (#288).
  const renew = diff.same && !otherOpen(flow);
  return {
    input: {
      ...input,
      slices: slices.map((s, i) => (diff.approved[i] ? { ...s, approved: true } : s)),
      loss: input.loss && !lossKept,
      changed: { lines, keep, removed, removedKeep },
    },
    ask: { slices: asked, lines: !renew && asked.length === 0, renew, lossKept, again: true },
  };
}

/** The renewal's show step: no screen; the reply of nothing asked goes through the same applier as
 * a click (oneScreen in design-tool.js: lock, stale check, approve). It yields once first, as a
 * screen does, so a record written meanwhile is caught by the stale check.
 * @param {(reply: Reply) => unknown} apply */
export const renewShow = async (apply) => {
  const reply = { values: { slices: {} } };
  await new Promise((r) => setImmediate(r));
  apply(reply);
  return reply;
};

/**
 * The change the owner asked for, with the slices he approved (asked and approved, or not asked),
 * or null when he asked none. @param {Ask} ask @param {Design} design
 * @param {Record<string, string>} given @param {boolean} linesChange
 * @returns {{ change: string, part: SliceContent[] } | null} */
function changeOf(ask, design, given, linesChange) {
  const changed = ask.slices.filter((id) => given[id] === "change");
  if (changed.length === 0 && !linesChange) return null;
  const part = design.slices
    .filter((s) => !ask.slices.includes(String(s.n)) || given[String(s.n)] === "approve")
    .map(sliceContent);
  return { change: changed.length ? `slice ${changed.join(", ")}` : "the changed lines", part };
}

/**
 * The owner's answer on what `ask` asked, checked. Only the asked parts are accepted.
 * @param {Ask} ask @param {Design} design @param {Reply | undefined} reply @returns {Read} */
export function readAnswer(ask, design, reply) {
  const given = /** @type {Record<string, string>} */ (reply?.values?.slices ?? {});
  const lines = reply?.values?.lines;
  const linesOk = ask.lines ? lines === "approve" || lines === "change" : lines === undefined;
  if (!linesOk || !answersExactly(given, ask.slices, ["approve", "change"]))
    return { refused: true };
  const change = changeOf(ask, design, given, lines === "change");
  if (change) return change;
  /** @type {DesignAnswer} */
  const answer = { slices: Object.fromEntries(design.slices.map((s) => [String(s.n), "approve"])) };
  if (reply?.values?.loss === "accept" || ask.lossKept) answer.loss = "accept";
  return { answer };
}

/** What a refused answer needed, for the tool's text. @param {Ask} ask */
export const askedWords = (ask) =>
  ask.lines
    ? 'the changed lines need "approve" or "change"'
    : `every asked slice (${ask.slices.join(", ")}) needs "approve" or "change", and no other`;

/**
 * Saves the slices the owner approved on a re-showing that was not approved as a whole, at Design
 * only. @param {FlowState} flow @param {SliceContent[]} part
 * @returns {{ state?: FlowState, error?: string }} */
export function savePartApproved(flow, part) {
  if (flow.at !== "design")
    return { error: `The issue is at "${flow.at}", not "design": nothing was written.` };
  return { state: { ...flow, partApproved: part.map(sliceContent) } };
}
