// The owner's removal of issues from the board (#296): one card names every issue, its step, what
// is deleted and which waiting issue goes on; the owner's one Yes removes them all in one write.
// Their GitHub issues stay open. Pure: a list in, a list out, no settings read. The ask tool files
// the card (ask-tool.remove.js); the store takes the answer (tasks-store.answer.js), refuses a late
// move of a removed issue (tasks-store.reopen.js flowMoveHold) and starts one again (op "restart").
import { randomUUID } from "node:crypto";
import { DISPLAY_NAMES } from "./flow-machine.js";
import { findOpenFlow, flowIssueOf, isOpenFlow, issueKeyOf, makeTask, markObjective, releaseWaitersOf, stateOf } from "./flow-task.js"; // prettier-ignore
import { openWaitCard } from "./tasks-store.wait.js";
import { closedByOther, isOther, otherWords } from "./tasks-store.other.js";
import { REMOVE_PRESET, RESTART_SUB_REFUSED } from "../../../lib/question-preset.js";
import { issueArg, issueLabel, parseIssueRef, sameIssue } from "../../../lib/issue-ref.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").RemovalRecord} RemovalRecord */
/** @typedef {import("./tasks-store.js").OpOrigin} OpOrigin */
/** What an answer on a removal card did (session-client-messages.js tells it apart): `removed`,
 * the Yes removed the issues; `kept`, No or Other, nothing removed; `stale`, the card no longer
 * showed the board, nothing removed, and `card` is the new card when one opened.
 * @typedef {{ outcome: "removed" | "kept" | "stale", card?: string }} RemovalOutcome */
/** @typedef {{ list: Task[], error?: string, info?: string, removal?: RemovalOutcome }} RemovalResult */

export const YES = "Yes, remove them";
export const NO = "No, keep them";
/** @type {import("../../../lib/question-preset.js").WrittenOption[]} */
const OPTIONS = [
  { label: YES, meaning: "Every issue listed leaves the board now, with what it lists. Its GitHub issue stays open.", upside: "The board shows only the work you still want.", downside: "Their approved Designs are gone: an issue you start again goes through those steps again." }, // prettier-ignore
  { label: NO, meaning: "Nothing is removed. Every issue stays at its step.", upside: "No approval is lost, and each issue can go on from its step.", downside: "The board stays as full as it is, with work you wanted to take off." }, // prettier-ignore
];
const WHY = "The owner asked to remove these issues from the board. Yes deletes what each line lists; the GitHub issues stay open."; // prettier-ignore
const REPLACED = "Closed: a newer removal order replaced this card. Nothing was removed.";
const CLOSED_WITH = "Closed: its issue was removed from the board.";

/** Is `t` a removal card? @param {Task | undefined} t */
export const isRemovalCard = (t) => t?.kind === "question" && t.preset === REMOVE_PRESET;

/** Is `t` a removal card still waiting for the owner? @param {Task} t */
const isOpenRemoval = (t) => isRemovalCard(t) && t.status !== "done";

/** `t` closed with no answer: the card shows "Closed" and `note`. @param {Task} t @param {string} note
 * @returns {Task} */
function closed(t, note) {
  const removal = t.removal ? { removal: { ...t.removal, outcome: note } } : {};
  return { ...t, status: "done", note, ...removal };
}

/** An unanswered How far question of one of the issues `gone` (#296 slice 3). @param {Task} t
 * @param {Set<string>} gone */
const openHowFar = (t, gone) =>
  t.kind === "question" &&
  t.preset === "how-far" &&
  t.status !== "done" &&
  t.answer == null &&
  t.other == null &&
  gone.has(issueKeyOf(t.issue) ?? "");

/**
 * The removal of `keys` (each with an open flow) as one write, nothing saved: the whole list is
 * taken off first, so an issue that waited on another removed issue is never said to go on; then
 * their open wait cards and unanswered How far questions close, each is marked dropped in the goal,
 * and the waiting issues that stay go back to their step (releaseWaitersOf).
 * @param {Task[]} list @param {string[]} keys
 * @returns {{ list: Task[], lines: string[], closed: string[] }} `lines`: "#B goes on at <step>."
 */
export function removalCore(list, keys) {
  const gone = new Set(keys);
  const flows = new Set(list.filter((t) => isOpenFlow(t) && gone.has(flowIssueOf(t) ?? "")));
  const waits = keys.map((k) => openWaitCard(list, k)?.id);
  const howFar = list.filter((t) => openHowFar(t, gone)).map((t) => t.id);
  const shut = new Set([...waits, ...howFar].filter((id) => id !== undefined));
  let next = list.filter((t) => !flows.has(t)).map((t) => (shut.has(t.id) ? closed(t, CLOSED_WITH) : t)); // prettier-ignore
  for (const k of keys) next = markObjective(next, k, "dropped");
  /** @type {string[]} */
  const lines = [];
  for (const k of keys) {
    const freed = releaseWaitersOf(next, k);
    next = freed.list;
    lines.push(...freed.lines);
  }
  return { list: next, lines, closed: [...shut] };
}

/** What Yes deletes of a flow in `state`. @param {Task["flow"] | undefined} state */
function lostOf(state) {
  const design = state?.design;
  if (!design) return "its place in the flow; it has no approved Design";
  const done = design.slices.filter((s) => s.done).length;
  return `its place in the flow, the approved Design and its slices (${done} of ${design.slices.length} finished)`; // prettier-ignore
}

/** The full text the card shows for `keys`, never cut: one line per issue (its step and what is
 * deleted), then which waiting issue goes on and where. @param {Task[]} list @param {string[]} keys
 * @returns {string} */
export function cardText(list, keys) {
  const lines = keys.map((k) => {
    const state = stateOf(findOpenFlow(list, k));
    const at = state ? (DISPLAY_NAMES[state.at] ?? state.at) : "an unreadable step";
    return `${issueLabel(k)} at ${at}: deletes ${lostOf(state)}.`;
  });
  const goes = removalCore(list, keys).lines;
  const after = goes.length
    ? `Goes on after the removal: ${goes.join(" ")}`
    : "No waiting issue goes on.";
  return [...lines, after, "The GitHub issues stay open."].join("\n");
}

/** A new removal card for `keys`, never a reused id (`rm-<uuid>`).
 * @param {Task[]} list @param {string[]} keys
 * @param {{ agent?: string, askedBy?: string, now: string }} spec @returns {Task} */
function removalCard(list, keys, spec) {
  const n = keys.length;
  const title = n === 1 ? `Remove ${issueLabel(keys[0] ?? "")} from the board?` : `Remove ${n} issues from the board?`; // prettier-ignore
  const base = makeTask(list, { title, owner: "user", status: "pending", agent: spec.agent, kind: "question", options: OPTIONS }, spec.now); // prettier-ignore
  /** @type {RemovalRecord} */
  const removal = { issues: keys, text: cardText(list, keys) };
  const asker = spec.askedBy ? { askedBy: spec.askedBy } : {};
  return { ...base, id: `rm-${randomUUID()}`, preset: REMOVE_PRESET, why: WHY, ...asker, removal };
}

/**
 * The owner's order to remove `keys` (board keys) as a card: the open removal card of an earlier
 * order closes, and a new one names the issues with an open flow. `off`: the issues named that
 * have no open flow, told to the agent and left off the card. None on the board: `error`, with
 * `list` still to be written: the newer order replaced the earlier card all the same.
 * @param {Task[]} list @param {string[]} keys @param {{ agent?: string, askedBy?: string, now: string }} spec
 * @returns {{ list: Task[], card: string, off: string[] } | { list: Task[], error: string }} */
export function openRemoval(list, keys, spec) {
  const unique = [...new Set(keys)];
  const named = unique.filter((k) => findOpenFlow(list, k));
  const off = unique.filter((k) => !named.includes(k));
  const before = list.some(isOpenRemoval) ? list.map((t) => (isOpenRemoval(t) ? closed(t, REPLACED) : t)) : list; // prettier-ignore
  if (!named.length)
    return { list: before, error: `no open flow on this board for ${off.map(issueLabel).join(", ")}; there is nothing to remove, and no card was opened.` }; // prettier-ignore
  const card = removalCard(before, named, spec);
  return { list: [...before, card], card: card.id, off };
}

/** The card answered without a removal (No, or Other): closed, nothing removed.
 * @param {Task[]} list @param {Task} card @param {Task} answered @param {string} outcome
 * @returns {RemovalResult} */
function kept(list, card, answered, outcome) {
  const removal = card.removal ? { removal: { ...card.removal, outcome } } : {};
  const next = { ...answered, status: /** @type {const} */ ("done"), note: outcome.slice(0, 500), ...removal }; // prettier-ignore
  return { list: list.map((t) => (t === card ? next : t)), info: outcome, removal: { outcome: "kept" } }; // prettier-ignore
}

/** Yes on a card that no longer shows the board: nothing removed; the card closes and a new one
 * opens with the issues still on the board (none left: no new card).
 * @param {Task[]} list @param {Task} card @param {string[]} keys @param {string} now
 * @returns {RemovalResult} */
function refreshed(list, card, keys, now) {
  if (!keys.length) {
    const note = "Closed: none of these issues is on the board now. Nothing was removed.";
    return { list: list.map((t) => (t === card ? closed(t, note) : t)), info: note, removal: { outcome: "stale" } }; // prettier-ignore
  }
  const next = removalCard(list, keys, { agent: card.agent, askedBy: card.askedBy, now });
  const note = `Closed: the board changed since this card opened. Nothing was removed. Card ${next.id} shows the issues as they are now.`; // prettier-ignore
  const shut = list.map((t) => (t === card ? closed(t, note) : t));
  return { list: [...shut, next], info: note, removal: { outcome: "stale", card: next.id } };
}

/** Yes: when the card still shows the board, every issue it names leaves it in one write
 * (removalCore) and the card keeps the list of removed issues; else refreshed.
 * @param {Task[]} list @param {Task} card @param {RemovalRecord} record @param {string} now
 * @returns {RemovalResult} */
function yes(list, card, record, now) {
  const keys = record.issues.filter((k) => findOpenFlow(list, k));
  if (!keys.length || cardText(list, keys) !== record.text) return refreshed(list, card, keys, now);
  const core = removalCore(list, keys);
  const outcome = [
    `Removed from the board: ${keys.map(issueLabel).join(", ")}. Their GitHub issues stay open.`,
    ...core.lines,
    ...(core.closed.length ? [`Closed with them: ${core.closed.join(", ")}.`] : []),
  ].join("\n");
  /** @type {Task} */
  const answered = { ...card, answer: YES, status: "done", note: outcome.slice(0, 500), removal: { ...record, removed: keys, outcome } }; // prettier-ignore
  return {
    list: core.list.map((t) => (t.id === card.id ? answered : t)),
    info: outcome,
    removal: { outcome: "removed" },
  };
}

/**
 * The owner's answer on a removal card (the page's task_update, `origin.by` "owner"): Yes removes
 * (yes), No keeps, typed words are Other and never a Yes. A closed card (answered, replaced) and an
 * `rm-` id that is no card here refuse, nothing removed. Undefined when the op is no such answer.
 * @param {Task[]} list @param {{ op: string, id?: string, answer?: string, typed?: boolean }} op
 * @param {OpOrigin} origin @param {string} now @returns {RemovalResult | undefined} */
export function removalAnswer(list, op, origin, now) {
  if (origin.by !== "owner" || op.op !== "update" || op.answer == null) return undefined;
  const card = list.find((t) => t.id === op.id);
  if (!card && String(op.id ?? "").startsWith("rm-"))
    return { list, error: `answer refused: ${op.id} is no removal card on this board; nothing was removed.` }; // prettier-ignore
  if (!card || !isRemovalCard(card) || !card.removal) return undefined;
  if (card.status === "done")
    return { list, error: `answer refused: ${card.id} is closed; nothing was removed. ${card.removal.outcome ?? ""}`.trim() }; // prettier-ignore
  const text = String(op.answer);
  if (isOther(card, op)) {
    const checked = otherWords(card, text);
    if ("error" in checked) return { list, error: checked.error };
    return kept(list, card, closedByOther(card, checked.words), "Other: nothing was removed. Every issue stays at its step."); // prettier-ignore
  }
  if (text === NO) return kept(list, card, { ...card, answer: NO }, "No: nothing was removed. Every issue stays at its step."); // prettier-ignore
  return yes(list, card, card.removal, now);
}

/** Why a board op on a removal card is refused, or undefined: only the owner's answer changes it,
 * and it stays on the board as the record of what was removed (a late move is refused by it).
 * @param {Task[]} list @param {{ op: string, id?: string, answer?: string }} op @param {OpOrigin} origin
 * @returns {string | undefined} */
export function removalGuard(list, op, origin) {
  if (op.op !== "update" && op.op !== "remove") return undefined;
  if (!isRemovalCard(list.find((t) => t.id === op.id))) return undefined;
  if (origin.by === "owner" && op.op === "update" && op.answer != null) return undefined;
  return `op "${op.op}" refused: ${op.id} is a removal card; only the owner's answer on it changes it, and it stays on the board as the record of what was removed. Nothing changed.`; // prettier-ignore
}

/** The key of the removed record that names `key`'s issue (sameIssue: `84` and `x#84` alike). */
const removedKey = (/** @type {Task} */ t, /** @type {string} */ key) =>
  isRemovalCard(t) ? t.removal?.removed?.find((k) => sameIssue(k, key)) : undefined;

/** The removal card whose Yes removed `key` and that no restart cleared, or undefined.
 * @param {Task[]} list @param {string} key */
const removedBy = (list, key) => list.find((t) => removedKey(t, key) !== undefined);

/** Why a flow move of `key` is refused because the owner removed it (a late move of an agent still
 * working on it), or undefined. @param {Task[]} list @param {string} key @returns {string | undefined} */
export function removedRefusal(list, key) {
  const card = findOpenFlow(list, key) ? undefined : removedBy(list, key);
  if (!card) return undefined;
  const n = issueLabel(key);
  return `op "flow" refused: ${n} was removed from the board by the owner (card ${card.id}). Stop all work on ${n} now and drop its handoff; nothing was moved and no row was made. Start it again only when the owner asks: {op:"restart", issue:${issueArg(key)}}.`; // prettier-ignore
}

/**
 * Op "restart": a removed issue starts again from zero, only when the owner asks. The removal
 * cards forget it and the goal's dropped mark is cleared, then `start` runs the first op "flow"
 * on that board; a refused start keeps everything as it was.
 * @param {Task[]} list @param {{ issue?: string | number, _by?: string }} op
 * @param {(list: Task[], op: { op: "flow", issue: string, _by?: string }) => { list: Task[], error?: string, info?: string }} start
 * @returns {{ list: Task[], error?: string, info?: string }} */
export function restartOp(list, op, start) {
  // `_by` "main" is stamped by the approver for the main session only; a helper gets its own label.
  if (op._by !== "main") return { list, error: `op "restart" refused: ${RESTART_SUB_REFUSED}` };
  const key = issueKeyOf(op.issue);
  if (!key) return { list, error: `op "restart" refused: issue "${op.issue}" is not a number. Send {op:"restart", issue:84}.` }; // prettier-ignore
  // Every removed key that names this issue (sameIssue); the exact key wins, else it must be one.
  const all = list.flatMap((t) => (isRemovalCard(t) ? (t.removal?.removed ?? []) : []));
  const matches = [...new Set(all.filter((k) => sameIssue(k, key)))];
  if (matches.length > 1 && !matches.includes(key))
    return { list, error: `op "restart" refused: ${issueLabel(key)} names ${matches.length} removed issues (${matches.map(issueLabel).join(", ")}); nothing changed. Send the one meant, e.g. {op:"restart", issue:${issueArg(matches[0])}}.` }; // prettier-ignore
  const was = matches.includes(key) ? key : matches[0];
  if (!was)
    return { list, error: `op "restart" refused: ${issueLabel(key)} was not removed from the board by the owner; nothing changed. Start or move it with op "flow".` }; // prettier-ignore
  const forget = (/** @type {RemovalRecord} */ r) => ({ ...r, removed: (r.removed ?? []).filter((k) => k !== was), restarted: [...(r.restarted ?? []), was] }); // prettier-ignore
  const cleared = list.map((t) => (isRemovalCard(t) && t.removal?.removed?.includes(was) ? { ...t, removal: forget(t.removal) } : t)); // prettier-ignore
  // The repo key when either form has one: a bare number is refused where repos keep own lists.
  const issue = parseIssueRef(key)?.repo ? key : was;
  const unmarked = markObjective(cleared, was, null);
  const res = start(unmarked, { op: "flow", issue, _by: op._by });
  return res.error ? { ...res, list } : res;
}
