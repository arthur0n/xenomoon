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
 *   keep?: unknown, issue?: number | string }} DesignInput */
/** @typedef {{ lines: DesignLines, slices: DesignSlice[], keep?: DesignKeep[] }} Design */
/** @typedef {import("../../../lib/types.js").DesignKeep} DesignKeep */
/** @typedef {{ slices: Record<string, "approve" | "change">, loss?: "accept" }} DesignAnswer */
/** @typedef {{ state?: FlowState, error?: string }} DesignResult */

/** The eight text lines of the template, in order: their one home is ui/lib/issue-texts.js. */
import { DESIGN_LINES, checkDesignText, togetherOf } from "../../../lib/issue-texts.js";
import { parseDesignPackages } from "../../../lib/design-packages.js";
import { unitTestLineError } from "../../../lib/design-tests.js";
import { findingKind } from "../../integrations/codex/design-findings.js";
import { checkKeep } from "./design-record.keep.js";
import { issueArg, issueLabel, parseIssueRef } from "../../../lib/issue-ref.js";
export { DESIGN_LINES };

/** @param {unknown} v */
const clean = (v) => (typeof v === "string" ? v.trim() : "");

/** Whether a "Not delivered" text names a loss: anything but "none" (trimmed, any case).
 * @param {string} text @returns {boolean} */
export const isLoss = (text) => text.trim().toLowerCase() !== "none";

/** The number the published heading carries (#286): 12 for a board key x#12; any other value
 * (a bare number, none) as given. @param {number | string | undefined} issue */
const ownNumber = (issue) => parseIssueRef(issue)?.number ?? issue;

/** @param {DesignSlice[]} slices */
const numbers = (slices) => slices.map((s) => s.n).join(", ") || "none";

/**
 * Why line `label` does not hold its template filled (#237), or null: the template's words (the
 * template less its closing "..."; any case, any whitespace between them, so a wrapped line holds
 * them) must be in the text, with something real after them, more than dots, quotes, colons or a
 * `<placeholder>`. @param {string} label @param {string} template
 * @param {string} text @returns {string | null}
 */
function templateError(label, template, text) {
  const words = template
    .replace(/\s*\.\.\.$/, "")
    .trim()
    .split(/\s+/);
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const found = new RegExp(escaped.join("\\s+"), "iu").exec(text);
  const rest = found ? text.slice(found.index + found[0].length).replace(/<[^>]*>/g, "") : "";
  if (/[\p{L}\p{N}]/u.test(rest)) return null;
  const what = found ? "does not fill" : "does not hold the words";
  return `the line "${label}" ${what} "${template}": write that line and fill it with a real run of the changed behaviour (a command, a page, a script), not only unit tests.`;
}

/** @param {DesignInput["lines"]} raw @returns {{ lines?: DesignLines, error?: string }} */
function checkLines(raw) {
  /** @type {Record<string, string>} */
  const lines = {};
  for (const { id, label, template } of DESIGN_LINES) {
    const v = clean(raw?.[id]);
    if (!v)
      return {
        error: `the line "${label}" is empty: write what changes, or "no change"${id === "notDelivered" ? ' (or "none")' : ""}.`,
      };
    const unfilled = template ? templateError(label, template, v) : null;
    if (unfilled) return { error: unfilled };
    // The "Test and proof" line also names its unit test, or why none (#241, ui/lib/design-tests.js).
    const untested = id === "test" ? unitTestLineError(label, v) : null;
    if (untested) return { error: untested };
    lines[id] = v;
  }
  return { lines: /** @type {DesignLines} */ (/** @type {unknown} */ (lines)) };
}

/**
 * Checks a Design against the template: every line filled, at least one slice, every
 * slice with a title and a text, and every size limit of ui/lib/issue-texts.js met (its
 * `checkDesignText` refusal is returned as is). Content is not judged ("no change",
 * "none" are fine), except a malformed `package:` word on External (ui/lib/design-packages.js),
 * refused with the word and the right form, and a "Test and proof" line without its proof
 * template filled (#237, `templateError`) or without its unit test named (#241, ui/lib/design-tests.js); a saved Design is never re-checked. Only this check runs the limits: a saved record is never re-measured. The
 * optional decisions to keep are checked by design-record.keep.js; `keep` is absent when none.
 * @param {DesignInput} input @returns {{ design?: Design, error?: string }}
 */
export function checkDesign(input) {
  const checked = checkLines(input?.lines);
  if (!checked.lines) return { error: checked.error };
  const { malformed } = parseDesignPackages(checked.lines.external);
  if (malformed.length)
    return {
      error: `the line "External" has a package change in a wrong form: ${malformed.join(" ")}`,
    };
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
  const { keep: rawKeep, issue } = input ?? {};
  const kept = checkKeep(rawKeep, issue);
  if (!kept.keep) return { error: kept.error };
  const keep = kept.keep.length > 0 ? kept.keep : undefined;
  const size = checkDesignText(checked.lines, slices, { issue: ownNumber(issue), keep });
  if (size.error) return { error: size.error };
  const design = { lines: checked.lines, slices: mirrorTogether(slices) };
  return { design: keep ? { ...design, keep } : design };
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
      error: `approve refused: ${issueLabel(flow.issue)} is at "${flow.at}", not "design". A Design is approved only at the Design step.`,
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
  if (design.keep?.length) record.keep = design.keep.map((k) => ({ ...k }));
  // The decisions kept from before a return to Design (#235) and the slices approved one by one
  // since the last approval (#292) are settled by this approval.
  const { earlierKeep: _settled, partApproved: _part, ...rest } = flow;
  return { state: { ...rest, design: record } };
}

/**
 * Ticks slice `n` done, at Build only. Never adds, removes or renames a slice.
 * @param {FlowState} flow @param {number} n @returns {DesignResult}
 */
export function markSlice(flow, n) {
  return changeSlice(flow, n, (s) => ({ ...s, done: true }));
}

/** The reds a slice may take in Build: this many (the second) moves the issue to Waiting for the
 * owner with its wait card (#83). The one fix allowed after a red is the first red. */
export const RED_LIMIT = 2;

/**
 * Marks slice `n` red: its Build failed its checks (#83). Counts `reds` on the slice, its own
 * counter apart from the fix rounds; `done` is untouched, and a later finished mark keeps the
 * count (a history of the slice). Same refusals as markSlice.
 * @param {FlowState} flow @param {number} n @returns {DesignResult}
 */
export function markSliceRed(flow, n) {
  return changeSlice(flow, n, (s) => ({ ...s, reds: (s.reds ?? 0) + 1 }));
}

/** The reds counted on slice `n` (0 when none or no such slice).
 * @param {FlowState} flow @param {number} n @returns {number} */
export function sliceReds(flow, n) {
  return flow.design?.slices.find((s) => s.n === n)?.reds ?? 0;
}

/** Slice `n` named for a reply or the owner: its number and title.
 * @param {FlowState} flow @param {number} n @returns {string} */
export function sliceName(flow, n) {
  const s = flow.design?.slices.find((x) => x.n === n);
  return s ? `slice ${n} "${s.title}"` : `slice ${n}`;
}

/** Slice `n` changed by `fn`, at Build only, on an approved Design, for an existing slice.
 * @param {FlowState} flow @param {number} n @param {(s: DesignSlice) => DesignSlice} fn
 * @returns {DesignResult} */
function changeSlice(flow, n, fn) {
  if (flow.at !== "build")
    return {
      error: `slice refused: ${issueLabel(flow.issue)} is at "${flow.at}", not "build". Slices are ticked off only during Build.`,
    };
  if (!flow.design)
    return {
      error: `slice refused: ${issueLabel(flow.issue)} has no approved Design. Go back to Design and get the owner's approval first.`,
    };
  const { slices } = flow.design;
  if (!slices.some((s) => s.n === n))
    return {
      error: `slice refused: there is no slice ${n}. Use one of the slice numbers: ${numbers(slices)}.`,
    };
  const next = slices.map((s) => (s.n === n ? fn(s) : s));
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
        `${issueLabel(flow.issue)} has no approved Design, so no slice can be finished. Move to waiting-owner ` +
        `({op:"flow", issue:${issueArg(flow.issue)}, to:"waiting-owner", why:"${issueLabel(flow.issue)} has no approved Design to build"}); from there, on the owner's word, move ` +
        `to design, get the Design approved, then build its slices.`,
    };
  const [first] = open;
  if (!first) return { ready: true };
  const named = open.map((s) => `${s.n} "${s.title}"`).join(", ");
  return {
    ready: false,
    missing:
      `a slice of the approved Design is not finished. Open: ${named}. Mark each slice finished when it is built ` +
      `({op:"flow", issue:${issueArg(flow.issue)}, slice:${first.n}}), then move to Review.`,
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
  const head = `${issueLabel(flow.issue)}: slice ${n} finished.`;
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
      error: `published refused: ${issueLabel(flow.issue)} has no approved Design. Get the owner's approval with the design tool, then publish the Design and Plan comments.`,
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
      error: `published refused: the Design and the Plan comment cannot both be comment ${next.design}. Write them again with the design tool ({op:"publish", issue:${issueArg(flow.issue)}}): each kind finds or creates its own comment.`,
    };
  return { state: { ...flow, published: next } };
}

/** @param {string[]} ids */
const idList = (ids) => ids.join(", ");

/** A time as milliseconds, or NaN when it does not parse. @param {unknown} t */
const ms = (t) => (typeof t === "string" ? new Date(t).getTime() : NaN);

/**
 * Saves the one Codex attack on the approved Design, at Design only. An attack with no
 * findings is still an attack. A saved attack is never replaced: a return to Design clears it
 * (flow-machine.js), and only then does a new attack run.
 * `reviewer` (#272): the Claude reviewer that attacked with Codex off; absent means Codex did.
 * @param {FlowState} flow @param {DesignFinding[]} findings @param {string} now @param {string} [file]
 * @param {string} [reviewer] @returns {DesignResult}
 */
export function saveAttack(flow, findings, now, file, reviewer) {
  if (flow.at !== "design")
    return {
      error: `attack refused: ${issueLabel(flow.issue)} is at "${flow.at}", not "design". A Design is attacked only at the Design step.`,
    };
  if (!flow.design)
    return {
      error: `attack refused: ${issueLabel(flow.issue)} has no approved Design. Only an approved Design is attacked: get the owner's approval first.`,
    };
  if (flow.attack) {
    const n = flow.attack.findings.length;
    return {
      error: `attack refused: ${issueLabel(flow.issue)} was already attacked (${n} finding${n === 1 ? "" : "s"}). A new attack runs only after a return to Design.`,
    };
  }
  /** @type {DesignAttack} */
  const attack = { at: now, findings: findings.map((f) => ({ ...f })), answers: {} };
  if (file) attack.file = file;
  if (reviewer) attack.reviewer = reviewer;
  return { state: { ...flow, attack } };
}

/** The ids of the attack's findings that were not dropped, in order.
 * @param {DesignAttack} attack @returns {string[]} */
const keptIds = (attack) =>
  attack.findings.map((f) => f.id).filter((id) => !Object.hasOwn(attack.drops ?? {}, id));

/** Who may drop which kind of finding. */
const DROP_SIDE = /** @type {const} */ ({ "product-owner": "business", "senior-analyst": "tech" });

/** A title as the drop compares it (#214): no case, no spaces. @param {unknown} t */
const titleKey = (t) => (typeof t === "string" ? t.toLowerCase().replace(/\s+/g, "") : "");

/**
 * Why the title a drop repeats is not the finding's, or null (#214): compared without case and
 * spaces; the refusal names the finding's real title and the finding that owns the given one.
 * @param {DesignAttack} attack @param {DesignFinding} f @param {unknown} given @returns {string | null}
 */
function titleError(attack, f, given) {
  const key = titleKey(given);
  if (!key)
    return `drop refused: no title given for ${f.id}. Repeat the finding's title (findingTitle), so the drop is the one you mean.`;
  if (key === titleKey(f.title)) return null;
  const owner = attack.findings.find((x) => titleKey(x.title) === key);
  const whose = owner
    ? `"${String(given).trim()}" is the title of ${owner.id}`
    : `no finding has the title "${String(given).trim()}"`;
  return `drop refused: the title given for ${f.id} is not its title. The title of ${f.id} is "${f.title ?? ""}"; ${whose}. Check the id, then drop again.`;
}

/**
 * Why `by` may not drop or undrop `f`, or null: the product-owner takes business findings, the
 * senior-analyst tech ones. @param {DesignFinding} f @param {string} by @param {"drop" | "undrop"} op
 * @returns {string | null}
 */
function sideError(f, by, op) {
  const kind = findingKind(f);
  const side = DROP_SIDE[/** @type {keyof typeof DROP_SIDE} */ (by)];
  if (side === kind) return null;
  return `${op} refused: ${f.id} is a ${kind} finding and the ${by} ${op}s only ${side} ones. Leave it to the ${kind === "business" ? "product-owner" : "senior-analyst"}.`;
}

/**
 * The finding a drop or undrop names, after its caller is checked, else why not.
 * @param {DesignAttack} attack @param {{ id?: unknown, by?: unknown }} d @param {"drop" | "undrop"} op
 * @returns {{ f: DesignFinding, by: string } | { error: string }}
 */
function dropTarget(attack, { id, by }, op) {
  if (typeof by !== "string" || !Object.hasOwn(DROP_SIDE, by))
    return {
      error: `${op} refused: "${String(by)}" may not ${op} a finding. Only the product-owner (business findings) or the senior-analyst (tech findings) ${op}s one.`,
    };
  const f = attack.findings.find((x) => x.id === id);
  if (!f)
    return {
      error: `${op} refused: ${String(id)} is not a finding of the attack. Use one of the finding ids: ${idList(attack.findings.map((x) => x.id)) || "none"}.`,
    };
  return { f, by };
}

/**
 * Why a drop does not fit the attack, or null. `by` is checked first, the rest in the order
 * of the refusals the dispatch lists.
 * @param {DesignAttack} attack @param {{ id?: unknown, why?: unknown, by?: unknown, findingTitle?: unknown }} drop
 * @returns {string | null}
 */
function dropError(attack, drop) {
  const target = dropTarget(attack, drop, "drop");
  if ("error" in target) return target.error;
  const { f, by } = target;
  if (!clean(drop.why))
    return `drop refused: no reason given for ${f.id}. Write in one sentence why the finding is dropped.`;
  if (Object.hasOwn(attack.drops ?? {}, f.id))
    return `drop refused: ${f.id} is already dropped. A finding is dropped once.`;
  if (Object.hasOwn(attack.answers ?? {}, f.id))
    return `drop refused: the owner already answered ${f.id}. An answered finding stays; only an unanswered one is dropped.`;
  return sideError(f, by, "drop") ?? titleError(attack, f, drop.findingTitle);
}

/**
 * Drops one finding of the saved attack before the owner answers, at Design only: the
 * product-owner drops a business finding, the senior-analyst a tech one (a finding with no kind
 * is tech), with one sentence why, repeating the finding's title (#214). A dropped finding is not
 * shown to the owner for an answer.
 * @param {FlowState} flow @param {{ id: string, why: string, by: "product-owner" | "senior-analyst", findingTitle: string }} drop
 * @param {string} now @returns {DesignResult}
 */
export function dropFinding(flow, drop, now) {
  if (flow.at !== "design")
    return {
      error: `drop refused: ${issueLabel(flow.issue)} is at "${flow.at}", not "design". Findings are dropped only at the Design step.`,
    };
  if (!flow.attack)
    return {
      error: `drop refused: ${issueLabel(flow.issue)} has no saved attack. Run the Codex design attack first.`,
    };
  const error = dropError(flow.attack, drop ?? {});
  if (error) return { error };
  const entry = { by: drop.by, why: clean(drop.why), at: now };
  const drops = { ...flow.attack.drops, [drop.id]: entry };
  return { state: { ...flow, attack: { ...flow.attack, drops } } };
}

/**
 * Why the owner's answer closes undrop, or null (#214): an answer on any finding (a NON-EMPTY
 * answers map: saveAttack starts it as {}) or his OK of the "0 kept" screen.
 * @param {DesignAttack} a @param {string} issue @returns {string | null}
 */
function answeredError(a, issue) {
  if (Object.keys(a.answers ?? {}).length > 0)
    return `undrop refused: the owner already answered the findings of ${issueLabel(issue)}. A drop is undone only before his answer.`;
  if (a.noneKeptOkAt)
    return `undrop refused: the owner already OK'd the "0 kept" screen of ${issueLabel(issue)}. A drop is undone only before his answer.`;
  return null;
}

/**
 * Brings a dropped finding back as kept (#214), at Design only and only until the owner answers:
 * refused once any finding has his answer or he OK'd the "0 kept" screen. Who may undrop is who may
 * drop it; one sentence why. The last undrop removes `drops`, the shape of an attack with none.
 * @param {FlowState} flow @param {{ id: string, why: string, by: "product-owner" | "senior-analyst" }} undrop
 * @returns {DesignResult}
 */
export function undropFinding(flow, undrop) {
  const a = flow.attack;
  if (flow.at !== "design" || !a)
    return {
      error: a
        ? `undrop refused: ${issueLabel(flow.issue)} is at "${flow.at}", not "design". Findings are undropped only at the Design step.`
        : `undrop refused: ${issueLabel(flow.issue)} has no saved attack. Run the Codex design attack first.`,
    };
  const target = dropTarget(a, undrop ?? {}, "undrop");
  if ("error" in target) return target;
  const { f, by } = target;
  if (!Object.hasOwn(a.drops ?? {}, f.id))
    return {
      error: `undrop refused: ${f.id} is not dropped. Only a dropped finding is undropped.`,
    };
  if (!clean(undrop.why))
    return {
      error: `undrop refused: no reason given for ${f.id}. Write in one sentence why the finding is kept again.`,
    };
  const error = answeredError(a, flow.issue) ?? sideError(f, by, "undrop");
  if (error) return { error };
  const { [f.id]: _gone, ...drops } = a.drops ?? {};
  const { drops: _old, ...rest } = a;
  const attack = Object.keys(drops).length ? { ...rest, drops } : rest;
  return { state: { ...flow, attack } };
}

/**
 * The owner's OK of the "0 kept, N dropped" screen, at Design only: saved only when the attack
 * has findings and every one was dropped. A second OK replaces the time.
 * @param {FlowState} flow @param {string} now @returns {DesignResult}
 */
export function ackNoneKept(flow, now) {
  if (flow.at !== "design")
    return {
      error: `OK refused: ${issueLabel(flow.issue)} is at "${flow.at}", not "design". The "0 kept" screen is answered only at the Design step.`,
    };
  if (!flow.attack)
    return {
      error: `OK refused: ${issueLabel(flow.issue)} has no saved attack. Run the Codex design attack first.`,
    };
  const kept = keptIds(flow.attack);
  if (kept.length > 0)
    return {
      error: `OK refused: finding ${idList(kept)} is kept. The owner answers the kept findings instead.`,
    };
  if (flow.attack.findings.length === 0)
    return {
      error: `OK refused: the attack of ${issueLabel(flow.issue)} has no findings and nothing was dropped, so there is nothing to OK.`,
    };
  return { state: { ...flow, attack: { ...flow.attack, noneKeptOkAt: now } } };
}

/**
 * The owner's answer on every KEPT finding of the attack (one not dropped), at Design only.
 * Every kept finding needs "change" or "leave"; an answer for a dropped finding or an id
 * outside the attack is refused. A second call
 * replaces the answers. `views`, when given, is the agent's view of every finding, saved
 * beside each answer in the same write; without it the answers are stored as before views.
 * @param {FlowState} flow @param {Record<string, "change" | "leave">} answers @param {string} now
 * @param {Record<string, FindingView>} [views]
 * @returns {DesignResult}
 */
export function answerFindings(flow, answers, now, views) {
  if (flow.at !== "design")
    return {
      error: `answer refused: ${issueLabel(flow.issue)} is at "${flow.at}", not "design". Findings are answered only at the Design step.`,
    };
  if (!flow.attack)
    return {
      error: `answer refused: ${issueLabel(flow.issue)} has no saved attack. Run the Codex design attack first.`,
    };
  const given = answers ?? {};
  const dropped = Object.keys(given).filter((id) => Object.hasOwn(flow.attack?.drops ?? {}, id));
  if (dropped.length > 0)
    return {
      error: `answer refused: finding ${idList(dropped)} was dropped. Answer only the kept findings.`,
    };
  const ids = keptIds(flow.attack);
  const missing = ids.filter((id) => !Object.hasOwn(given, id));
  if (missing.length > 0)
    return {
      error: `answer refused: finding ${idList(missing)} has no answer. Answer "change" or "leave" for every kept finding.`,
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
 * attack (its `at`), every finding answer with its time, every drop and the owner's OK of the
 * "0 kept" screen. Two equal stamps mean no approval, attack, answer, drop or OK was written in
 * between. Slice ticks (Build only) and comment ids are left out.
 * @param {FlowState} flow @returns {string}
 */
export function designStamp(flow) {
  const { design, attack } = flow;
  return JSON.stringify({
    approvedAt: design ? design.approvedAt : null,
    attack: attack
      ? {
          at: attack.at,
          answers: attack.answers ?? {},
          // only when present: a record with neither keeps the stamp string it had before drops
          ...(attack.drops ? { drops: attack.drops } : {}),
          ...(attack.noneKeptOkAt ? { noneKeptOkAt: attack.noneKeptOkAt } : {}),
          ...(attack.otherAt ? { otherAt: attack.otherAt } : {}),
        }
      : null,
    // only when present (#292): an older record keeps its stamp; a partial approval is a write
    ...(flow.partApproved ? { partApproved: flow.partApproved } : {}),
  });
}

/**
 * Whether the Design may leave the Design step: approved, attacked, every kept (not dropped)
 * finding answered, every "change" answered before the latest approval, and, when every finding
 * was dropped, the owner's OK of the "0 kept" screen saved. An attack with no findings needs none. A missing attack is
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
  const { findings, answers, noneKeptOkAt } = flow.attack;
  const against = openAgainstApproval(flow);
  if (against.other) return { ready: false, missing: against.other };
  const kept = keptIds(flow.attack);
  if (findings.length > 0 && kept.length === 0 && !noneKeptOkAt)
    return {
      ready: false,
      missing: `every finding (${findings.length}) was dropped: show the owner the "0 kept, ${findings.length} dropped" screen with the design tool and save the OK.`,
    };
  const open = kept.filter((id) => !answers?.[id]);
  if (open.length > 0)
    return {
      ready: false,
      missing: `finding ${idList(open)} has no answer: show the findings with the design tool.`,
    };
  if (against.approval) return { ready: false, missing: against.approval };
  const unreadable = kept.filter((id) => Number.isNaN(ms(answers[id]?.at)));
  if (unreadable.length > 0)
    return {
      ready: false,
      missing: `the answer time of finding ${idList(unreadable)} is unreadable: show the findings to the owner again with the design tool.`,
    };
  if (against.change) return { ready: false, missing: against.change };
  return { ready: true };
}

/**
 * What of the owner's is open against the current approval, each as designReady's text, or null:
 * Other on the findings not before it (#288), an unreadable approval time, a kept finding answered
 * "change" not before it. A new approval time clears each, so the design tool never renews an
 * approval with no screen while any is open (#292, ownerOpen). Read by designReady, one home.
 * @param {FlowState} flow @returns {{ other: string | null, approval: string | null, change: string | null }} */
export function openAgainstApproval(flow) {
  const { design, attack } = flow;
  if (!design || !attack) return { other: null, approval: null, change: null };
  const approved = ms(design.approvedAt);
  const other =
    attack.otherAt && !(ms(attack.otherAt) < approved)
      ? `the owner answered Other on the findings of ${issueLabel(flow.issue)}: rewrite the Design on his words and get a new approval with the design tool.`
      : null;
  const approval = Number.isNaN(approved)
    ? `the approval time of the Design ("${design.approvedAt}") is unreadable: show the Design to the owner again with the design tool and get a new approval.`
    : null;
  const stale = keptIds(attack).filter((id) => {
    const a = attack.answers?.[id];
    return a?.answer === "change" && !(ms(a.at) < approved);
  });
  const change = stale.length
    ? `finding ${idList(stale)} was answered "change" after the last approval: the owner asked to change the Design: rewrite it and get a new approval.`
    : null;
  return { other, approval, change };
}

/** Whether anything of the owner's is open against the current approval (openAgainstApproval).
 * @param {FlowState} flow */
export const ownerOpen = (flow) => {
  const o = openAgainstApproval(flow);
  return [o.other, o.approval, o.change].some((t) => t !== null);
};
