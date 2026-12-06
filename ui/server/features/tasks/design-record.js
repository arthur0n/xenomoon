/**
 * The Design of one issue as pure record code: the nine-line template (eight text lines
 * and the slices), the owner's approval, and the slices ticked off during Build. No file
 * access, no config, no `process`: the hook plugin/hooks/flow-reject.mjs loads the pure
 * flow modules next to this one. Refusals return `{ error }` with no `state`.
 */

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").DesignLines} DesignLines */
/** @typedef {import("../../../lib/types.js").DesignSlice} DesignSlice */
/** @typedef {import("../../../lib/types.js").DesignRecord} DesignRecord */
/** @typedef {import("../../../lib/types.js").DesignFinding} DesignFinding */
/** @typedef {import("../../../lib/types.js").DesignAttack} DesignAttack */
/** @typedef {import("../../../lib/types.js").FindingView} FindingView */
/** `issue`: the issue number the comments will carry, so the whole-text limit measures the
 * exact heading published (default 1).
 * @typedef {{ lines?: Partial<DesignLines>, slices?: Array<{ title?: string, text?: string, together?: unknown }>,
 *   issue?: number | string }} DesignInput */
/** @typedef {{ lines: DesignLines, slices: DesignSlice[] }} Design */
/** @typedef {{ slices: Record<string, "approve" | "change">, loss?: "accept" }} DesignAnswer */
/** @typedef {{ state?: FlowState, error?: string }} DesignResult */

/** The eight text lines of the template, in order: their one home is ui/lib/issue-texts.js. */
import { DESIGN_LINES, checkDesignText, togetherOf } from "../../../lib/issue-texts.js";
export { DESIGN_LINES };

/** @param {unknown} v */
const clean = (v) => (typeof v === "string" ? v.trim() : "");

/** Whether a "Not delivered" text names a loss: anything but "none" (trimmed, any case).
 * @param {string} text @returns {boolean} */
export const isLoss = (text) => text.trim().toLowerCase() !== "none";

/** @param {DesignSlice[]} slices */
const numbers = (slices) => slices.map((s) => s.n).join(", ") || "none";

/** @param {DesignInput["lines"]} raw @returns {{ lines?: DesignLines, error?: string }} */
function checkLines(raw) {
  /** @type {Record<string, string>} */
  const lines = {};
  for (const { id, label } of DESIGN_LINES) {
    const v = clean(raw?.[id]);
    if (!v)
      return {
        error: `the line "${label}" is empty: write what changes, or "no change"${id === "notDelivered" ? ' (or "none")' : ""}.`,
      };
    lines[id] = v;
  }
  return { lines: /** @type {DesignLines} */ (/** @type {unknown} */ (lines)) };
}

/**
 * Checks a Design against the template: every line filled, at least one slice, every
 * slice with a title and a text, and every size limit of ui/lib/issue-texts.js met (its
 * `checkDesignText` refusal is returned as is). Content is not judged ("no change",
 * "none" are fine). Only this check runs the limits: a saved record is never re-measured.
 * @param {DesignInput} input @returns {{ design?: Design, error?: string }}
 */
export function checkDesign(input) {
  const checked = checkLines(input?.lines);
  if (!checked.lines) return { error: checked.error };
  const raw = Array.isArray(input?.slices) ? input.slices : [];
  if (raw.length === 0)
    return { error: "the slices are missing: write at least one slice, with a title and a text." };
  /** @type {DesignSlice[]} */
  const slices = [];
  for (const [i, s] of raw.entries()) {
    const one = checkSlice(s, i + 1, raw.length);
    if (!one.slice) return { error: one.error };
    slices.push(one.slice);
  }
  const size = checkDesignText(checked.lines, slices, { issue: input?.issue });
  if (size.error) return { error: size.error };
  return { design: { lines: checked.lines, slices: mirrorTogether(slices) } };
}

/**
 * Slice `n` of a Design of `k` slices, checked: a title, a text and a valid `together`.
 * @param {{ title?: unknown, text?: unknown, together?: unknown } | undefined} s @param {number} n
 * @param {number} k @returns {{ slice?: DesignSlice, error?: string }} */
function checkSlice(s, n, k) {
  const t = clean(s?.title);
  const text = clean(s?.text);
  if (!t || !text)
    return {
      error: `slice ${n} has no ${t ? "text" : "title"}: give slice ${n} both a title and a text.`,
    };
  const together = checkTogether(s?.together, n, k);
  if (!together.list) return { error: together.error };
  return { slice: { n, title: t, text, together: together.list, done: false } };
}

/**
 * The `together` list of slice `n` of a Design of `k` slices, checked: absent means none; every
 * value a whole number that is another slice of this Design, once.
 * @param {unknown} raw @param {number} n @param {number} k
 * @returns {{ list?: number[], error?: string }} */
function checkTogether(raw, n, k) {
  if (raw === undefined || raw === null) return { list: [] };
  const fix = `"together" lists the numbers of the other slices of this Design (1 to ${k}) that slice ${n} can be built together with.`;
  if (!Array.isArray(raw))
    return { error: `slice ${n} has a "together" that is not a list. ${fix}` };
  /** @type {number[]} */
  const list = [];
  for (const v of /** @type {unknown[]} */ (raw)) {
    const bad = wrongTogether(v, n, k, list);
    if (bad)
      return { error: `slice ${n} has a wrong "together": ${JSON.stringify(v)} ${bad}. ${fix}` };
    list.push(/** @type {number} */ (v));
  }
  return { list };
}

/** Why `v` cannot be in the `together` list of slice `n` (of `k`) after `list`, or "".
 * @param {unknown} v @param {number} n @param {number} k @param {number[]} list */
function wrongTogether(v, n, k, list) {
  if (typeof v !== "number" || !Number.isInteger(v)) return "is not a whole number";
  if (v === n) return "is the slice's own number";
  if (v < 1 || v > k) return "is not the number of a slice of this Design";
  return list.includes(v) ? "is listed twice" : "";
}

/** Each `together` made two-way (slice 2 lists 3 → slice 3 lists 2) and sorted ascending; a
 * slice with none carries no field, the same shape as a slice saved before the field existed.
 * @param {DesignSlice[]} slices @returns {DesignSlice[]} */
function mirrorTogether(slices) {
  /** @type {Map<number, Set<number>>} */
  const sets = new Map(slices.map((s) => [s.n, new Set(togetherOf(s))]));
  for (const s of slices) for (const m of togetherOf(s)) sets.get(m)?.add(s.n);
  return slices.map(({ together: _, ...s }) => {
    const list = [...(sets.get(s.n) ?? [])].sort((a, b) => a - b);
    return list.length > 0 ? { ...s, together: list } : s;
  });
}

// The one reader of a slice's mark lives in ui/lib (the comment writers and the screen use it too).
export { togetherOf };

/**
 * The owner's approval of a Design, at Design only. Every slice must be answered
 * "approve"; a "Not delivered" line other than "none" needs `loss: "accept"`.
 * @param {FlowState} flow @param {Design} design @param {DesignAnswer} answer @param {string} now
 * @returns {DesignResult}
 */
export function approve(flow, design, answer, now) {
  if (flow.at !== "design")
    return {
      error: `approve refused: #${flow.issue} is at "${flow.at}", not "design". A Design is approved only at the Design step.`,
    };
  const given = answer?.slices ?? {};
  const open = design.slices.filter((s) => given[String(s.n)] !== "approve").map((s) => s.n);
  if (open.length > 0)
    return {
      error: `approve refused: slice ${open.join(", ")} not approved. Change the Design and ask again, or answer "approve" for every slice.`,
    };
  const loss = isLoss(design.lines.notDelivered);
  if (loss && answer?.loss !== "accept")
    return {
      error: `approve refused: the line "Not delivered" names a loss ("${design.lines.notDelivered}"). The owner must accept it (loss: "accept"), or the Design must deliver it and say "none".`,
    };
  /** @type {DesignRecord} */
  const record = {
    lines: { ...design.lines },
    slices: design.slices.map((s) => ({ ...s, done: false })),
    approvedAt: now,
  };
  if (loss) record.lossAccepted = true;
  return { state: { ...flow, design: record } };
}

/**
 * Ticks slice `n` done, at Build only. Never adds, removes or renames a slice.
 * @param {FlowState} flow @param {number} n @returns {DesignResult}
 */
export function markSlice(flow, n) {
  if (flow.at !== "build")
    return {
      error: `slice refused: #${flow.issue} is at "${flow.at}", not "build". Slices are ticked off only during Build.`,
    };
  if (!flow.design)
    return {
      error: `slice refused: #${flow.issue} has no approved Design. Go back to Design and get the owner's approval first.`,
    };
  const { slices } = flow.design;
  if (!slices.some((s) => s.n === n))
    return {
      error: `slice refused: there is no slice ${n}. Use one of the slice numbers: ${numbers(slices)}.`,
    };
  const next = slices.map((s) => (s.n === n ? { ...s, done: true } : s));
  return { state: { ...flow, design: { ...flow.design, slices: next } } };
}

/** The slices not yet done; `null` when the flow has no Design record (not the same as `[]`).
 * @param {FlowState} flow @returns {DesignSlice[] | null} */
export function openSlices(flow) {
  return flow.design ? flow.design.slices.filter((s) => s.done === false) : null;
}

/**
 * Whether the Build may leave for Review: every slice of the approved Design finished. No
 * Design record is never read as "all slices finished". Answers like designReady.
 * @param {FlowState} flow @returns {{ ready: true } | { ready: false, missing: string }}
 */
export function slicesFinished(flow) {
  const open = openSlices(flow);
  if (open === null)
    return {
      ready: false,
      missing:
        `#${flow.issue} has no approved Design, so no slice can be finished. Move to waiting-owner ` +
        `({op:"flow", issue:${flow.issue}, to:"waiting-owner"}); from there, on the owner's word, move ` +
        `to design, get the Design approved, then build its slices.`,
    };
  const [first] = open;
  if (!first) return { ready: true };
  const named = open.map((s) => `${s.n} "${s.title}"`).join(", ");
  return {
    ready: false,
    missing:
      `a slice of the approved Design is not finished. Open: ${named}. Mark each slice finished when it is built ` +
      `({op:"flow", issue:${flow.issue}, slice:${first.n}}), then move to Review.`,
  };
}

/**
 * Where the slices stand after slice `n` was finished, in one line. Pure: reads only
 * `flow.design.slices`, so the board can reuse it.
 * @param {FlowState} flow @param {number} n @returns {string}
 */
export function sliceLine(flow, n) {
  const slices = flow.design?.slices ?? [];
  const open = slices.filter((s) => s.done === false);
  const head = `#${flow.issue}: slice ${n} finished.`;
  if (open.length === 0) {
    const k = slices.length;
    return `${head} All ${k} slice${k === 1 ? " is" : "s are"} finished: the issue can move to Review.`;
  }
  return `${head} Open: ${numbers(open)}. Finished: ${numbers(slices.filter((s) => s.done))}.`;
}

/** The record comments whose GitHub ids a flow keeps. */
const PUBLISHED_KINDS = Object.freeze(/** @type {const} */ (["design", "plan"]));

/**
 * Saves the GitHub comment ids of the Design and Plan comments on `flow.published`, merged
 * with the ids already there. They sit beside `design`, not inside it, so a new approval
 * (approve spreads the flow) and a return to Design (flowRules drops only `design`) keep
 * them, and the same comments are replaced, not duplicated. Needs an approved Design.
 * @param {FlowState} flow @param {{ design?: unknown, plan?: unknown }} ids @returns {DesignResult}
 */
export function setPublished(flow, ids) {
  if (!flow.design)
    return {
      error: `published refused: #${flow.issue} has no approved Design. Get the owner's approval with the design tool, then publish the Design and Plan comments.`,
    };
  const given = ids && typeof ids === "object" ? ids : {};
  const unknown = Object.keys(given).filter(
    (k) => !PUBLISHED_KINDS.includes(/** @type {any} */ (k)),
  );
  if (unknown.length > 0)
    return {
      error: `published refused: ${unknown.join(", ")} is not a record comment. Give only ${PUBLISHED_KINDS.join(" and ")} ids.`,
    };
  if (!PUBLISHED_KINDS.some((k) => Object.hasOwn(given, k)))
    return {
      error: `published refused: no comment id given. Pass {design: "<id>"}, {plan: "<id>"} or both.`,
    };
  const bad = PUBLISHED_KINDS.filter(
    (k) => Object.hasOwn(given, k) && !(typeof given[k] === "string" && /^\d+$/.test(given[k])),
  );
  if (bad.length > 0)
    return {
      error: `published refused: the ${bad.join(" and ")} comment id is not a string of digits. Pass the GitHub comment id as a string, such as "1234567890".`,
    };
  /** @type {{ design?: string, plan?: string }} */
  const next = { ...flow.published };
  for (const k of PUBLISHED_KINDS)
    if (Object.hasOwn(given, k)) next[k] = /** @type {string} */ (given[k]);
  if (next.design && next.design === next.plan)
    return {
      error: `published refused: the Design and the Plan comment cannot both be comment ${next.design}. Write them again with the design tool ({op:"publish", issue:${flow.issue}}): each kind finds or creates its own comment.`,
    };
  return { state: { ...flow, published: next } };
}

/** @param {string[]} ids */
const idList = (ids) => ids.join(", ");

/** A time as milliseconds, or NaN when it does not parse. @param {unknown} t */
const ms = (t) => (typeof t === "string" ? new Date(t).getTime() : NaN);

/**
 * Saves the one Codex attack on the approved Design, at Design only. An attack with no
 * findings is still an attack. A Design is attacked once: a saved attack is never replaced.
 * @param {FlowState} flow @param {DesignFinding[]} findings @param {string} now @param {string} [file]
 * @returns {DesignResult}
 */
export function saveAttack(flow, findings, now, file) {
  if (flow.at !== "design")
    return {
      error: `attack refused: #${flow.issue} is at "${flow.at}", not "design". A Design is attacked only at the Design step.`,
    };
  if (!flow.design)
    return {
      error: `attack refused: #${flow.issue} has no approved Design. Only an approved Design is attacked: get the owner's approval first.`,
    };
  if (flow.attack) {
    const n = flow.attack.findings.length;
    return {
      error: `attack refused: #${flow.issue} was already attacked (${n} finding${n === 1 ? "" : "s"}). A Design is attacked once; the saved attack stays.`,
    };
  }
  /** @type {DesignAttack} */
  const attack = { at: now, findings: findings.map((f) => ({ ...f })), answers: {} };
  if (file) attack.file = file;
  return { state: { ...flow, attack } };
}

/**
 * The owner's answer on every finding of the attack, at Design only. Every finding needs
 * "change" or "leave", and no answer may name an id outside the attack. A second call
 * replaces the answers. `views`, when given, is the agent's view of every finding, saved
 * beside each answer in the same write; without it the answers are stored as before views.
 * @param {FlowState} flow @param {Record<string, "change" | "leave">} answers @param {string} now
 * @param {Record<string, FindingView>} [views]
 * @returns {DesignResult}
 */
export function answerFindings(flow, answers, now, views) {
  if (flow.at !== "design")
    return {
      error: `answer refused: #${flow.issue} is at "${flow.at}", not "design". Findings are answered only at the Design step.`,
    };
  if (!flow.attack)
    return {
      error: `answer refused: #${flow.issue} has no saved attack. Run the Codex design attack first.`,
    };
  const given = answers ?? {};
  const ids = flow.attack.findings.map((f) => f.id);
  const missing = ids.filter((id) => !Object.hasOwn(given, id));
  if (missing.length > 0)
    return {
      error: `answer refused: finding ${idList(missing)} has no answer. Answer "change" or "leave" for every finding.`,
    };
  const unknown = Object.keys(given).filter((id) => !ids.includes(id));
  if (unknown.length > 0)
    return {
      error: `answer refused: ${idList(unknown)} is not a finding of the attack. Use only the finding ids: ${idList(ids) || "none"}.`,
    };
  const bad = ids.filter((id) => given[id] !== "change" && given[id] !== "leave");
  if (bad.length > 0)
    return {
      error: `answer refused: finding ${idList(bad)} has an answer that is neither "change" nor "leave".`,
    };
  const viewError = views === undefined ? null : checkViews(views, ids);
  if (viewError) return { error: viewError };
  /** @type {DesignAttack["answers"]} */
  const stored = {};
  for (const id of ids) {
    stored[id] = { answer: /** @type {"change" | "leave"} */ (given[id]), at: now };
    const v = views?.[id];
    if (v) Object.assign(stored[id], { view: v.view, why: v.why.trim() });
  }
  return { state: { ...flow, attack: { ...flow.attack, answers: stored } } };
}

/**
 * Why the agent's views do not fit the attack, or null: every finding id needs "agree" or
 * "disagree" and a non-blank why, and no view may name an id outside the attack.
 * @param {unknown} views @param {string[]} ids @returns {string | null}
 */
function checkViews(views, ids) {
  if (views === null || typeof views !== "object" || Array.isArray(views))
    return `answer refused: the views are not a map of finding id to { view, why }.`;
  const given = /** @type {Record<string, unknown>} */ (views);
  const missing = ids.filter((id) => !Object.hasOwn(given, id));
  if (missing.length > 0)
    return `answer refused: finding ${idList(missing)} has no view. Give "agree" or "disagree" and why for every finding.`;
  const unknown = Object.keys(given).filter((id) => !ids.includes(id));
  if (unknown.length > 0)
    return `answer refused: ${idList(unknown)} is not a finding of the attack. Use only the finding ids: ${idList(ids) || "none"}.`;
  const bad = ids.filter((id) => {
    const entry = given[id];
    if (entry === null || typeof entry !== "object") return true;
    const v = /** @type {{ view?: unknown, why?: unknown }} */ (entry);
    if (v.view !== "agree" && v.view !== "disagree") return true;
    return typeof v.why !== "string" || v.why.trim() === "";
  });
  if (bad.length > 0)
    return `answer refused: finding ${idList(bad)} has a view that is not "agree" or "disagree" with a non-blank why.`;
  return null;
}

/**
 * The fingerprint of the Design part of a flow record: what a Design or findings screen was
 * shown against. It covers the approval (its `approvedAt`, new on every approval), the saved
 * attack (its `at`) and every finding answer with its time. Two equal stamps mean no approval,
 * attack or answer was written in between. Slice ticks (Build only) and comment ids are left out.
 * @param {FlowState} flow @returns {string}
 */
export function designStamp(flow) {
  const { design, attack } = flow;
  return JSON.stringify({
    approvedAt: design ? design.approvedAt : null,
    attack: attack ? { at: attack.at, answers: attack.answers ?? {} } : null,
  });
}

/**
 * Whether the Design may leave the Design step: approved, attacked, every finding
 * answered, and every "change" answered before the latest approval. A missing attack is
 * never read as "no findings"; an unparsable time is not ready.
 * @param {FlowState} flow @returns {{ ready: true } | { ready: false, missing: string }}
 */
export function designReady(flow) {
  if (!flow.design)
    return {
      ready: false,
      missing: "the owner has not approved the Design: show it with the design tool.",
    };
  if (!flow.attack)
    return { ready: false, missing: "the Design was not attacked: run the Codex design attack." };
  const { findings, answers } = flow.attack;
  const open = findings.map((f) => f.id).filter((id) => !answers?.[id]);
  if (open.length > 0)
    return {
      ready: false,
      missing: `finding ${idList(open)} has no answer: show the findings with the design tool.`,
    };
  const approved = ms(flow.design.approvedAt);
  if (Number.isNaN(approved))
    return {
      ready: false,
      missing: `the approval time of the Design ("${flow.design.approvedAt}") is unreadable: show the Design to the owner again with the design tool and get a new approval.`,
    };
  const unreadable = findings.map((f) => f.id).filter((id) => Number.isNaN(ms(answers[id]?.at)));
  if (unreadable.length > 0)
    return {
      ready: false,
      missing: `the answer time of finding ${idList(unreadable)} is unreadable: show the findings to the owner again with the design tool.`,
    };
  const stale = findings
    .map((f) => ({ id: f.id, a: answers[f.id] }))
    .filter(({ a }) => a?.answer === "change")
    .filter(({ a }) => {
      const at = ms(a?.at);
      return Number.isNaN(approved) || Number.isNaN(at) || !(at < approved);
    })
    .map(({ id }) => id);
  if (stale.length > 0)
    return {
      ready: false,
      missing: `finding ${idList(stale)} was answered "change" after the last approval: the owner asked to change the Design: rewrite it and get a new approval.`,
    };
  return { ready: true };
}
