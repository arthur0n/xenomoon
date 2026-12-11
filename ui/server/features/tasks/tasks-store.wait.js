// The wait card of Waiting for the owner (#112 R11): the board question task the store opens when
// an issue enters that state, the owner's answer on it, and the guards around it. Pure: a list in,
// a list out; tasks-store.js reads and writes the board. The owner answers the card the way every
// board question is answered (the page's task_update); the store records it here, told by the
// caller's origin (`by: "owner"`), never guessed. An agent cannot answer it (waitCardGuard).
import {
  DISPLAY_NAMES,
  allowedMoves,
  answerWait,
  canonicalIssue,
  fromLegacyTitle,
  waitRefusal,
} from "./flow-machine.js";
import { dropsOf } from "./flow-machine.drops.js";
import { findOpenFlow, flowIssueOf, isOpenFlow, landingOf, makeTask } from "./flow-task.js";
import { MAX_OWN_WORDS } from "./tasks-store.setup.js";
import { optionLabel } from "../../../lib/question-preset.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
/** @typedef {{ by?: "owner" }} OpOrigin */
/** @typedef {import("./flow-task.js").ProjectRules} ProjectRules */
/** The rules of issue `issue`'s moves (the store reads them). @typedef {(issue: string) => ProjectRules} RulesOf */
/** One option of a wait card: the move `to`, its label and what it does (#153).
 * @typedef {{ to: string, label: string, meaning: string }} WaitOption */

/** The options of the wait card of `state`, one per allowed move (#153): "Go on at <from>" for
 * the return, "Back to <step>" for a move that drops something, "Go to <step>" for any other, each
 * with what it does; the cancel text comes from flow-machine.drops.js. The step named is where the
 * move lands under `rules` (landingOf: a hold such as Ready, not published), so a label is the
 * truth. A pick of an option is that move (ownerWaitAnswer).
 * @param {WaitFlow} state @param {ProjectRules} [rules] @returns {WaitOption[]} */
export function waitOptions(state, rules = {}) {
  return allowedMoves(state).map((to) => {
    const lands = landingOf(state, to, rules);
    const name = DISPLAY_NAMES[lands] ?? lands;
    const drop = dropsOf(state, to);
    const label = to === state.from ? `Go on at ${name}` : `${drop ? "Back to" : "Go to"} ${name}`;
    const kept = drop ? `cancels ${drop.text}` : "keeps every approval";
    const held =
      lands === to ? "" : `; the project's rules stop it there, not at ${DISPLAY_NAMES[to] ?? to}`;
    return { to, label, meaning: `${kept}${held}` };
  });
}

/** The one server rule for "this task is a wait card": a question task marked `wait` (the page's
 * twin is card-rules.js isWaitCard). @param {Task | undefined} t @returns {boolean} */
export const isWaitCard = (t) => t?.kind === "question" && t.wait === true;

/** A wait card the owner can still answer: open and the owner's (#112 R11e).
 * @param {Task | undefined} t @returns {boolean} */
const answerable = (t) => isWaitCard(t) && t?.status !== "done" && t?.owner === "user";

/** The one rule for "`t` is the open wait card of the flow of issue `key`": answerable and about
 * that same issue. A card a wait names that is about another issue (a legacy board merged in under
 * a colliding id) counts as missing (#112 R11e).
 * @param {Task | undefined} t @param {string | undefined} key @returns {boolean} */
const answerableFor = (t, key) => answerable(t) && key != null && canonicalIssue(t?.issue) === key;

/** The open flow task of `issue` and its state (the stored one, else read from a legacy title).
 * @param {Task[]} list @param {string | number | undefined} issue */
export function openFlowOf(list, issue) {
  const key = canonicalIssue(issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  /** @type {WaitFlow | null | undefined} */
  const state = open && (open.flow ?? fromLegacyTitle(open.title));
  return { key, open, state };
}

/** The open (unanswered) wait card of `issue`: the board question task the owner must answer
 * before the issue leaves Waiting for the owner, or undefined (#112 R11).
 * @param {Task[]} list @param {string | number} issue @returns {Task | undefined} */
export function openWaitCard(list, issue) {
  const { key, state } = openFlowOf(list, issue);
  const wait = state?.at === "waiting-owner" ? state.wait : undefined;
  const card = wait && !wait.answered ? list.find((t) => t.id === wait.card) : undefined;
  return answerableFor(card, key) ? card : undefined;
}

/** The ids every wait of the board still waits on (`flow.wait.card` of an open flow in Waiting for
 * the owner, unanswered), whatever the card's state: the bulk closers and the pruner skip them
 * (#112 R11e). @param {Task[]} list @returns {Set<string>} */
export function heldWaitCards(list) {
  const ids = list.flatMap((t) => {
    const w = isOpenFlow(t) && t.flow?.at === "waiting-owner" ? t.flow.wait : undefined;
    return w && !w.answered ? [w.card] : [];
  });
  return new Set(ids);
}

/** The list with a fresh wait card for every issue held in Waiting for the owner whose card is
 * missing, closed or no longer the owner's (#112 R11e repair), so no issue is held without a card
 * to answer; `cards` names the cards opened (none: the same list).
 * @param {Task[]} list @param {string} now @param {RulesOf} rulesOf
 * @returns {{ list: Task[], cards: string[] }} */
export function repairWaits(list, now, rulesOf) {
  let next = list;
  /** @type {string[]} */
  const cards = [];
  for (const t of list.filter(isOpenFlow)) {
    const why = "The earlier card of this wait was lost; this card replaces it.";
    const issue = flowIssueOf(t);
    const res = withWaitCard(next, issue, now, undefined, why, issue ? rulesOf(issue) : {});
    if (res.card) cards.push(res.card);
    next = res.list;
  }
  return { list: next, cards };
}

/** The list with a wait card for `issue` when its open flow is in Waiting for the owner with none
 * (#112 R11): a question task for the owner (`issue` and `wait` set, the allowed moves as options)
 * and `flow.wait.card` naming it. Same list (and no `card`) when nothing is opened.
 * @param {Task[]} list @param {string | number | undefined} issue @param {string} now
 * @param {string | undefined} agent @param {string} [why] a line for the owner, kept as the card's note
 * @param {ProjectRules} [rules] the issue's rules, for where each option lands (waitOptions)
 * @returns {{ list: Task[], card?: string }} */
export function withWaitCard(list, issue, now, agent, why, rules = {}) {
  const { key, open, state } = openFlowOf(list, issue);
  if (!key || !open || state?.at !== "waiting-owner") return { list };
  // A wait keeps its card unless the card was lost (missing, closed, taken from the owner or
  // about another issue).
  if (
    state.wait &&
    (state.wait.answered ||
      answerableFor(
        list.find((t) => t.id === state.wait?.card),
        key,
      ))
  )
    return { list };
  const from = state.from ? ` (from ${DISPLAY_NAMES[state.from] ?? state.from})` : "";
  const spec = {
    title: `#${key} is waiting for the owner${from}. Where does it go next?`,
    options: waitOptions(state, rules).map(({ label, meaning }) => ({ label, meaning })),
    owner: "user",
    status: "pending",
    agent,
    ...(why ? { note: why } : {}),
    kind: /** @type {const} */ ("question"),
  };
  const card = makeTask(list, spec, now);
  const flow = { ...state, wait: { card: card.id } };
  const next = list.map((t) => (t.id === open.id ? { ...t, flow } : t));
  return {
    list: [...next, { ...card, issue: Number(key), wait: /** @type {const} */ (true) }],
    card: card.id,
  };
}

/** Op "flow" out of Waiting for the owner before the owner's answer on the wait card: refused
 * (waitRefusal), with a missing card opened now (`write`: the list to store). Undefined when the
 * move may go on.
 * @param {Task[]} list @param {{ issue?: string | number, to?: string, _by?: string }} op
 * @param {string} now @param {ProjectRules} rules the issue's rules (withWaitCard)
 * @returns {{ list: Task[], error: string, write?: true } | undefined} */
export function waitHold(list, op, now, rules) {
  const { key, state } = openFlowOf(list, op.issue);
  const error = state && op.to != null ? waitRefusal(state, String(op.to)) : undefined;
  if (!error) return undefined;
  const carded = withWaitCard(list, key, now, op._by, undefined, rules);
  if (!carded.card) return { list, error };
  return { list: carded.list, error: `${error} Card ${carded.card} is open now.`, write: true };
}

/** Why a board op on a wait card is refused, or undefined (#112 R11b, R11d, R11e): only the
 * owner's answer (ownerWaitAnswer) changes it, so the board path cannot bypass the wait.
 * @param {Task[]} list @param {{ op: string, id?: string, answer?: string, status?: string }} op
 * @param {OpOrigin} origin @returns {string | undefined} */
export const waitCardGuard = (list, op, origin) =>
  agentAnswerGuard(list, op, origin) ??
  openCardGuard(list, op, origin) ??
  closedCardGuard(list, op);

/** Why an update that reopens a CLOSED wait card is refused (a status other than done), for
 * every origin; undefined otherwise. A closed card cannot be answered and holds nothing, so
 * reopened it would only show as an open question (#112 R11e).
 * @param {Task[]} list @param {{ op: string, id?: string, status?: string }} op
 * @returns {string | undefined} */
function closedCardGuard(list, op) {
  if (op.op !== "update" || op.status == null || op.status === "done") return undefined;
  const target = list.find((t) => t.id === op.id);
  if (!isWaitCard(target) || target?.status !== "done") return undefined;
  return `op "update" refused: ${op.id} is a closed wait card of #${target.issue}; it cannot be answered or reopened. A new wait opens its own card; nothing changed.`;
}

/** Why a change to the OPEN wait card is refused; undefined otherwise. One allow-list: the only
 * change it takes is the owner's answer (an option pick or typed words, ownerWaitAnswer); every
 * other update (owner, kind, issue, options, wait, title, note, status) and op "remove" is
 * refused, for the owner and an agent alike. A closed card (its issue left the wait) is like any
 * closed task.
 * @param {Task[]} list @param {{ op: string, id?: string, answer?: string }} op
 * @param {OpOrigin} origin @returns {string | undefined} */
function openCardGuard(list, op, origin) {
  if (op.op !== "update" && op.op !== "remove") return undefined;
  if (origin.by === "owner" && op.op === "update" && op.answer != null) return undefined;
  const target = list.find((t) => t.id === op.id);
  if (!isWaitCard(target) || openWaitCard(list, target?.issue ?? "")?.id !== op.id)
    return undefined;
  return `op "${op.op}" refused: ${op.id} is the open wait card of #${target?.issue}; only the owner's answer changes it and it closes only by that answer. Answer the card by picking an option; nothing changed.`;
}

/** Why an agent's answer on a wait card is refused, or undefined (#112 R11b).
 * @param {Task[]} list @param {{ op: string, id?: string, answer?: string }} op @param {OpOrigin} origin
 * @returns {string | undefined} */
function agentAnswerGuard(list, op, origin) {
  if (origin.by === "owner" || op.op !== "update" || op.answer == null) return undefined;
  const target = list.find((t) => t.id === op.id);
  if (!isWaitCard(target) || target?.issue == null) return undefined;
  return `op "update" refused: ${op.id} is the wait card of #${target.issue}; only the owner's answer on it closes it and lets the issue leave Waiting for the owner. Wait for that answer.`;
}

/**
 * The owner's answer on a wait card (#112 R11c), from the page's task_update (`origin.by` is
 * "owner"). A click on an option of the open card records it in one write: the card is done with
 * `answer`, and the flow's `wait` is answered (answerWait). `move` names the move of the option
 * picked (waitOptions), which the store then makes as the owner's confirmed move (#153); an option
 * of a card from before #153 (a bare move id) names none, and the orchestrator moves. Typed
 * words (`typed: true`, or text that is no option) are kept as `ownWords` and the card stays open,
 * as on every preset question card. A card that is no longer open refuses, nothing changed.
 * Undefined when the op is no owner answer on a wait card.
 * @param {Task[]} list @param {{ op: string, id?: string, answer?: string, typed?: boolean }} op
 * @param {OpOrigin} origin @param {RulesOf} rulesOf the rules the card's labels were made with
 * @returns {{ list: Task[], error?: string, info?: string, move?: { issue: string, to: string } } | undefined} */
export function ownerWaitAnswer(list, op, origin, rulesOf) {
  if (origin.by !== "owner" || op.op !== "update" || op.answer == null) return undefined;
  const card = list.find((t) => t.id === op.id);
  if (!card || !isWaitCard(card)) return undefined;
  const { open, state } = openFlowOf(list, card.issue);
  if (!open || !state || openWaitCard(list, card.issue ?? "")?.id !== card.id)
    return {
      list,
      error: `answer refused: ${card.id} is the wait card of #${card.issue} and is no longer open; nothing changed.`,
    };
  const text = String(op.answer);
  const isOption = (card.options ?? []).some((o) => optionLabel(o) === text);
  if (op.typed === true || !isOption) return keepWords(list, card, text);
  const res = answerWait(state, card.id);
  if (!res.state) return { list, error: res.error };
  const flow = res.state;
  /** @type {Task["status"]} */
  const done = "done";
  const next = list.map((t) => {
    if (t.id === open.id) return { ...t, flow };
    return t.id === card.id ? { ...t, answer: text.slice(0, 1000), status: done } : t;
  });
  return { list: next, move: pickedMove(state, text, rulesOf(state.issue)) };
}

/** The move of the option labelled `text` on the wait card of `state` (waitOptions), or undefined
 * (an option of a card from before #153). @param {WaitFlow} state @param {string} text
 * @param {ProjectRules} rules */
function pickedMove(state, text, rules) {
  const to = waitOptions(state, rules).find((o) => o.label === text)?.to;
  return to ? { issue: state.issue, to } : undefined;
}

/** The owner's typed words on the open wait card: kept as `ownWords`, the card stays open and
 * the wait unanswered. Empty or too long words are refused, nothing stored.
 * @param {Task[]} list @param {Task} card @param {string} text
 * @returns {{ list: Task[], error?: string, info?: string }} */
function keepWords(list, card, text) {
  const words = text.trim();
  if (!words) return { list, error: `answer refused: ${card.id} got no words; nothing was stored.` }; // prettier-ignore
  if (words.length > MAX_OWN_WORDS)
    return {
      list,
      error: `answer refused: the typed words are ${words.length} characters; at most ${MAX_OWN_WORDS} are kept. Shorten them and send again; nothing was stored.`,
    };
  const info = `Not recorded: kept as the owner's own words. #${card.issue} leaves Waiting for the owner only on the owner's click on an option of card ${card.id}.`;
  /** @type {Task} */
  const next = { ...card, ownWords: words, note: info };
  return { list: list.map((t) => (t === card ? next : t)), info };
}
