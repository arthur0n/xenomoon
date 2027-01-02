// The wait card of Waiting for the owner (#112 R11): the board question task the store opens when
// an issue enters that state, the owner's answer on it, and the guards around it. Pure: a list in,
// a list out; tasks-store.js reads and writes the board. The owner answers the card the way every
// board question is answered (the page's task_update); the store records it here, told by the
// caller's origin (`by: "owner"`), never guessed. An agent cannot answer it (waitCardGuard).
import {
  DISPLAY_NAMES,
  allowedMoves,
  answerWait,
  fromLegacyTitle,
  move,
  waitRefusal,
} from "./flow-machine.js";
import { dropsOf } from "./flow-machine.drops.js";
import { findOpenFlow, flowIssueOf, isOpenFlow, issueKeyOf, landingOf, makeTask } from "./flow-task.js"; // prettier-ignore
import { closedByOther, isOther, otherWords } from "./tasks-store.other.js";
import { cardIssue, cardOption } from "../../../lib/question-preset.js";
import { ACCEPT_REVIEW, DECLINE_REVIEW, cardShows, inRepo, mainOptions, mainTitle, pickLabel, reviewedOf } from "./tasks-store.wait.main.js"; // prettier-ignore
import { packageCard, packageOptions, packagePick } from "./tasks-store.wait.package.js";
import { recordsCard, recordsOptions, recordsPick } from "./tasks-store.wait.records.js";
import { PARTS_WHY, partsCard, partsOptions, partsPick } from "./tasks-store.wait.parts.js";
import { adoptCard, adoptOptions, adoptPick } from "./tasks-store.wait.adopt.js";
import { acceptCard, acceptOptions, acceptPick } from "./tasks-store.wait.accept.js";
import { isP0Card, nextP0, p0Answer, p0Card, p0Options, p0Shown, p0Told } from "./tasks-store.wait.p0.js"; // prettier-ignore
import { LOST_CARD_WHY, WAIT_WHY, moveTradeOff } from "./tasks-store.wait.why.js";
import { contextRefusal } from "../../../lib/card-context.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { MOVE_LABEL } from "../../../lib/wait-labels.js";
import { DB_ASK_RULE, isDbAsk } from "../../../lib/db-ask.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
/** @typedef {{ by?: "owner", session?: string }} OpOrigin */
/** @typedef {import("./flow-task.js").ProjectRules} ProjectRules */
/** The rules of issue `issue`'s moves (the store reads them). @typedef {(issue: string) => ProjectRules} RulesOf */
/** The owner's pick of "Merge as it is" (#164): the issue, its wait card (still open), the head
 * commit and the counts the CARD shows (its `reviewed`). The seam of the merge: the caller posts
 * the "accepted" receipt (merge-decision.js), merges, then answers the card. `why` when the flow's
 * kept review is no longer the card's: nothing may be accepted (the mismatch path). On the card
 * of a develop → main review (#189): `mainPr`, that pull request, and `decline` for "Do not merge".
 * @typedef {{ issue: string, card: string, head: string, counts: import("../../../lib/merge-decision.js").ReviewCounts, why?: string, mainPr?: number, repo?: string, decline?: true }} AcceptPick */
/** One option of a wait card: the move `to`, its label and what it does (#153), what the owner gains
 * and what he loses by it (#350).
 * @typedef {{ to: string } & import("../../../lib/question-preset.js").WrittenOption} WaitOption */

export { ACCEPT_REVIEW, DECLINE_REVIEW };
/** The `to` of "One more fix round" on the wait card of a Publish review (#164): the store grants
 * the round and moves to Fix (grantFixRound, then tasks-store.js pickMove). */
export const FIX_ROUND = "fix-round";

/** The Publish review the wait of `state` shows (#164): only a wait entered from Publish whose
 * flow holds a review record. @param {WaitFlow} state */
export const reviewOf = (state) =>
  state.at === "waiting-owner" && state.from === "publish" ? state.review : undefined;

/** The card's text of a review: the counts line, then the complete review text.
 * @param {import("../../../lib/types.js").ReviewRecord} review @returns {string} */
export function reviewFindings(review) {
  const { head, counts: c, text } = review;
  const line = `P0 ${c.p0} · P1 ${c.p1} · P2 ${c.p2} · P3 ${c.p3} on commit ${head.slice(0, 12)}${inRepo(review)}`; // prettier-ignore
  return `${line}\n\n${text}`;
}

/** The options of the wait card of `state`, one per allowed move (#153): "Go on at <from>" for
 * the return, "Back to <step>" for a move that drops something, "Go to <step>" for any other, each
 * with what it does; the cancel text comes from flow-machine.drops.js. The step named is where the
 * move lands under `rules` (landingOf: a hold such as Ready, not published), so a label is the
 * truth. A pick of an option is that move (ownerWaitAnswer). A wait from Publish with a review
 * (reviewOf, #164) offers "Merge as it is" and "One more fix round" instead of the return to
 * Publish, which would only run the same review on the same commit again; while a rejected P0 of
 * that review waits for the owner's answer (#162), only "Rejection stands" and "Fix it" (p0Options).
 * A review of the develop → main pull request (#189): only "Merge as it is" and "Do not merge".
 * @param {WaitFlow} state @param {ProjectRules} [rules] @returns {WaitOption[]} */
export function waitOptions(state, rules = {}) {
  const pkg = packageOptions(state) ?? recordsOptions(state) ?? partsOptions(state) ?? adoptOptions(state, rules) ?? acceptOptions(state); // prettier-ignore
  if (pkg) return pkg;
  const review = reviewOf(state);
  const main = mainOptions(review);
  if (main) return main;
  const p0 = nextP0(review);
  if (p0) return p0Options(p0);
  const moves = allowedMoves(state)
    .filter((to) => !review || to !== state.from)
    .map((to) => moveOption(state, to, rules));
  if (!review) return moves;
  const short = review.head.slice(0, 12);
  return [
    { to: ACCEPT_REVIEW, label: "Merge as it is", meaning: `accepts these findings on commit ${short} and merges`, upside: "The change is merged now, with no more fix rounds to wait for.", downside: "The problems the review found go in with it and must be fixed later." }, // prettier-ignore
    { to: FIX_ROUND, label: "One more fix round", meaning: "back to Fix for one round", upside: "The problems the review found can be fixed before the change is merged.", downside: "It takes one more round of work and a new review, which can find problems again." }, // prettier-ignore
    ...moves,
  ];
}

/** The option of the move of `state` to `to` (waitOptions).
 * @param {WaitFlow} state @param {string} to @param {ProjectRules} rules @returns {WaitOption} */
function moveOption(state, to, rules) {
  const lands = landingOf(state, to, rules);
  const name = DISPLAY_NAMES[lands] ?? lands;
  const drop = dropsOf(state, to);
  const prefix = to === state.from ? MOVE_LABEL.goOn : drop ? MOVE_LABEL.backTo : MOVE_LABEL.goTo;
  const label = `${prefix} ${name}`;
  const kept = drop ? `cancels ${drop.text}` : "keeps every approval";
  const held =
    lands === to ? "" : `; the project's rules stop it there, not at ${DISPLAY_NAMES[to] ?? to}`;
  return { to, label, meaning: `${kept}${held}`, ...moveTradeOff(to, { back: to === state.from, drops: !!drop }) }; // prettier-ignore
}

/** The list a wait card's pick moves from and the flow move it makes (tasks-store.js pickMove, the
 * owner's pick only): "One more fix round" → the list with the round granted (grantFixRound) and
 * "fix"; any other pick → the list and its move.
 * @param {Task[]} list @param {{ issue: string, to: string }} pick @returns {{ list: Task[], to: string }} */
export const pickBase = (list, pick) =>
  pick.to === FIX_ROUND
    ? { list: grantFixRound(list, pick.issue), to: "fix" }
    : (packagePick(list, pick) ??
      recordsPick(list, pick) ??
      partsPick(list, pick) ??
      adoptPick(list, pick) ??
      acceptPick(list, pick) ?? { list, to: pick.to });

/** The list with the open flow of `issue`, waiting from Publish with a review, granted one more fix
 * round (`fixGranted` + 1) and back at Publish by the machine's return, so the counted Publish →
 * Fix move that follows is inside the limit (#164); the list unchanged when the flow is not that wait.
 * @param {Task[]} list @param {string} issue @returns {Task[]} */
function grantFixRound(list, issue) {
  const { open, state } = openFlowOf(list, issue);
  const back = state && reviewOf(state) ? move(state, "publish").state : undefined;
  if (!open || !back) return list;
  const flow = { ...back, fixGranted: (state?.fixGranted ?? 0) + 1 };
  return list.map((t) => (t.id === open.id ? { ...t, flow } : t));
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
const answerableFor = (t, key) => answerable(t) && key != null && issueKeyOf(t?.issue) === key;

/** The open flow task of `issue` and its state (the stored one, else read from a legacy title).
 * `issue` is a resolved key (`12` or `x#12`, #265), kept as given.
 * @param {Task[]} list @param {string | number | undefined} issue */
export function openFlowOf(list, issue) {
  const key = issueKeyOf(issue);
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
 * to answer; `cards` names the cards opened (none: the same list). An answered wait is held from
 * it, a wait answered by Other (#288, `wait.other`) included: its card stays closed.
 * @param {Task[]} list @param {string} now @param {RulesOf} rulesOf
 * @returns {{ list: Task[], cards: string[] }} */
export function repairWaits(list, now, rulesOf) {
  let next = list;
  /** @type {string[]} */
  const cards = [];
  for (const t of list.filter(isOpenFlow)) {
    const issue = flowIssueOf(t);
    const res = withWaitCard(next, issue, now, undefined, LOST_CARD_WHY, issue ? rulesOf(issue) : {}); // prettier-ignore
    if (res.card) cards.push(res.card);
    next = res.list;
  }
  return { list: next, cards };
}

/** The list with a wait card for `issue` when its open flow is in Waiting for the owner with none
 * (#112 R11): a question task for the owner (`issue` and `wait` set, the allowed moves as options)
 * and `flow.wait.card` naming it. Same list (and no `card`) when nothing is opened. The card's
 * `why` (#230) is the server's own for its waits (cardShown), else the kept `flow.waitWhy`, else
 * `why`; a card without what it is about, a why, or an option's meaning, upside or downside is not
 * opened: `refusal` (contextRefusal) names the missing part, `noWhy` says the why is one of them, and
 * the list is unchanged.
 * @param {Task[]} list @param {string | number | undefined} issue @param {string} now
 * @param {string | undefined} agent @param {string} [why] the why when the wait keeps none (a lost card)
 * @param {ProjectRules} [rules] the issue's rules, for where each option lands (waitOptions)
 * @param {string} [askedBy] the key of the session whose op opened the wait (#156), kept as the
 *   card's `askedBy` so the answer goes there; absent when no session caused it (a repair)
 * @returns {{ list: Task[], card?: string, refusal?: string, noWhy?: boolean }} */
export function withWaitCard(list, issue, now, agent, why, rules = {}, askedBy) {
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
  const shown = cardShown(key, state);
  const asked = shown.why ?? state.waitWhy ?? why;
  const spec = {
    title: shown.title,
    options: waitOptions(state, rules).map(cardOption),
    owner: "user",
    status: "pending",
    agent,
    kind: /** @type {const} */ ("question"),
  };
  const refusal = contextRefusal({ about: spec.title, why: asked, options: spec.options });
  if (refusal) return { list, refusal, noWhy: !asked?.trim() };
  const card = { ...makeTask(list, spec, now), why: asked };
  const flow = { ...state, wait: { card: card.id } };
  const next = list.map((t) => (t.id === open.id ? { ...t, flow } : t));
  const findings = shown.fields;
  return {
    list: [
      ...next,
      {
        ...card,
        issue: cardIssue(key),
        wait: /** @type {const} */ (true),
        ...findings,
        ...(askedBy ? { askedBy } : {}),
      },
    ],
    card: card.id,
  };
}

/** The title of the wait card of `state` and the fields it shows (withWaitCard). The review's
 * findings ride in their own field, never cut like the note (#164); the card of a rejected P0
 * (#162) shows that P0 and its rejection instead (p0Card), and names it (`rejectedP0`, p0Shown).
 * Each wait the server opens itself names its own why (#230, WAIT_WHY); a plain wait has none here.
 * @param {string} key @param {WaitFlow} state
 * @returns {{ title: string, why?: string, fields: { findings?: string, reviewed?: Task["reviewed"], rejectedP0?: Task["rejectedP0"] } }} */
function cardShown(key, state) {
  const pkg = packageCard(key, state);
  if (pkg) return { ...pkg, why: WAIT_WHY.package };
  const rec = recordsCard(key, state);
  if (rec) return { ...rec, why: WAIT_WHY.records };
  const parts = partsCard(key, state);
  if (parts) return { ...parts, why: PARTS_WHY };
  const adopt = adoptCard(key, state);
  if (adopt) return { ...adopt, why: WAIT_WHY.adopt };
  const accept = acceptCard(key, state); // its why is the agent's: the problems named (#240)
  if (accept) return accept;
  const review = reviewOf(state);
  const p0 = nextP0(review);
  if (review && p0) {
    const c = p0Card(key, review, p0);
    const fields = { findings: c.findings, rejectedP0: p0Shown(review, p0) };
    return { title: c.title, why: WAIT_WHY.p0, fields };
  }
  // One plain sentence, the same on the card and in the notification body (#211).
  const from = state.from ? ` at ${DISPLAY_NAMES[state.from] ?? state.from}` : "";
  const title = review?.mainPr ? mainTitle(key, review) : `${issueLabel(key)} stopped${from}. Choose where it goes next.`; // prettier-ignore
  if (!review) return { title, fields: {} };
  const why = review.mainPr ? WAIT_WHY.main : WAIT_WHY.review;
  return { title, why, fields: { findings: reviewFindings(review), reviewed: reviewedOf(review) } };
}

/** Op "flow" out of Waiting for the owner before the owner's answer on the wait card: refused
 * (waitRefusal), with a missing card opened now (`write`: the list to store). Undefined when the
 * move may go on.
 * @param {Task[]} list @param {{ issue?: string | number, to?: string, _by?: string, _session?: string }} op
 * @param {string} now @param {ProjectRules} rules the issue's rules (withWaitCard)
 * @returns {{ list: Task[], error: string, write?: true } | undefined} */
export function waitHold(list, op, now, rules) {
  const { key, state } = openFlowOf(list, op.issue);
  const error = state && op.to != null ? waitRefusal(state, String(op.to)) : undefined;
  if (!error) return undefined;
  const carded = withWaitCard(list, key, now, op._by, LOST_CARD_WHY, rules, op._session);
  if (!carded.card) return { list, error };
  return { list: carded.list, error: `${error} Card ${carded.card} is open now.`, write: true };
}

/** Why op "flow" into a plain wait (no package, adopt, accept or records) whose why asks the owner
 * a schema-change yes is refused (#269), or undefined: nothing moves (tasks-store.js flowMove).
 * @param {{ to?: string, why?: string, package?: unknown, adopt?: unknown, accept?: unknown, records?: unknown }} op
 * @returns {string | undefined} */
export function dbWaitRefusal(op) {
  const plain = op.to === "waiting-owner" && !op.package && !op.adopt && !op.accept && !op.records; // prettier-ignore
  return plain && isDbAsk(op.why) ? `op "flow" refused: ${DB_ASK_RULE} Nothing moved.` : undefined; // prettier-ignore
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
  return `op "update" refused: ${op.id} is a closed wait card of ${issueLabel(target.issue ?? "")}; it cannot be answered or reopened. A new wait opens its own card; nothing changed.`;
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
  return `op "${op.op}" refused: ${op.id} is the open wait card of ${issueLabel(target?.issue ?? "")}; only the owner's answer changes it and it closes only by that answer. Answer the card by picking an option; nothing changed.`;
}

/** Why an agent's answer on a wait card is refused, or undefined (#112 R11b).
 * @param {Task[]} list @param {{ op: string, id?: string, answer?: string }} op @param {OpOrigin} origin
 * @returns {string | undefined} */
function agentAnswerGuard(list, op, origin) {
  if (origin.by === "owner" || op.op !== "update" || op.answer == null) return undefined;
  const target = list.find((t) => t.id === op.id);
  if (!isWaitCard(target) || target?.issue == null) return undefined;
  return `op "update" refused: ${op.id} is the wait card of ${issueLabel(target.issue)}; only the owner's answer on it closes it and lets the issue leave Waiting for the owner. Wait for that answer.`;
}

/**
 * The owner's answer on a wait card (#112 R11c), from the page's task_update (`origin.by` is
 * "owner"). A click on an option of the open card records it in one write: the card is done with
 * `answer`, and the flow's `wait` is answered (answerWait). `move` names the move of the option
 * picked (waitOptions), which the store then makes as the owner's confirmed move (#153); an option
 * of a card from before #153 (a bare move id) names none, and the orchestrator moves. Typed
 * words (`typed: true`, or text that is no option) are Other (#288, otherClose): the card closes
 * with `other` and nothing moves. A card that is no longer open refuses, nothing changed.
 * A pick of "Merge as it is" (ACCEPT_REVIEW, #164) answers nothing and moves nothing: it comes
 * back as `accept` (the issue, the reviewed head and its counts) for the caller to merge; the card
 * stays open until that caller answers it.
 * Undefined when the op is no owner answer on a wait card.
 * @param {Task[]} list @param {{ op: string, id?: string, answer?: string, typed?: boolean }} op
 * A pick on the card of a rejected P0 (#162) goes through p0Pick.
 * @param {OpOrigin} origin @param {RulesOf} rulesOf the rules the card's labels were made with
 * @param {string} [now] the time of a next card that opens
 * @param {(key: string) => boolean} [isLive] is the session with this key live (otherSession)
 * @returns {{ list: Task[], error?: string, info?: string, move?: { issue: string, to: string }, accept?: AcceptPick } | undefined} */
export function ownerWaitAnswer(
  list,
  op,
  origin,
  rulesOf,
  now = new Date().toISOString(),
  isLive = () => false,
) {
  // prettier-ignore
  if (origin.by !== "owner" || op.op !== "update" || op.answer == null) return undefined;
  const card = list.find((t) => t.id === op.id);
  if (!card || !isWaitCard(card)) return undefined;
  const { open, state } = openFlowOf(list, card.issue);
  if (!open || !state || openWaitCard(list, card.issue ?? "")?.id !== card.id)
    return {
      list,
      error: `answer refused: ${card.id} is the wait card of ${issueLabel(String(card.issue))} and is no longer open; nothing changed.`,
    };
  const text = String(op.answer);
  const at = { list, open, card, state, text };
  if (isOther(card, op)) return otherClose(at, rulesOf(state.issue), isLive, origin.session);
  return optionPick(at, rulesOf(state.issue), now);
}

/** The owner's Other on the open wait card (#288): his words are the answer. The card closes with
 * `other` and no `answer`; the wait is answered (answerWait) and keeps `other`: the words and the
 * session they go to (otherSession), so repairWaits opens no new card. Nothing moves and nothing is
 * approved or saved: no option was picked. The card's note, which the answer turn carries, lists
 * the moves the agent may make now. Empty or too long words are refused, nothing changed.
 * @param {{ list: Task[], open: Task, card: Task, state: WaitFlow, text: string }} at
 * @param {ProjectRules} rules @param {(key: string) => boolean} isLive
 * @param {string} [session] the answering page's session
 * @returns {{ list: Task[], error?: string, info?: string }} */
function otherClose({ list, open, card, state, text }, rules, isLive, session) {
  const checked = otherWords(card, text);
  if ("error" in checked) return { list, error: checked.error };
  const res = answerWait(state, card.id);
  if (!res.state?.wait) return { list, error: res.error };
  const to = otherSession(state, card, isLive) ?? session;
  const other = { words: checked.words, ...(to ? { session: to } : {}) };
  const flow = { ...res.state, wait: { ...res.state.wait, other } };
  const note = otherNote(state, rules);
  const closed = closedByOther(card, checked.words, { note, ...(to ? { askedBy: to } : {}) });
  const next = list.map((t) => (t.id === open.id ? { ...t, flow } : t.id === card.id ? closed : t)); // prettier-ignore
  return { list: next, info: note };
}

/** The live session that holds the issue of `state` (its flow's `session`, #271), else the live
 * session that opened the card (`askedBy`), else undefined: the words go there.
 * @param {WaitFlow} state @param {Task} card @param {(key: string) => boolean} isLive */
const otherSession = (state, card, isLive) =>
  [state.session, card.askedBy].find((k) => k != null && isLive(k));

/** The note of a wait card closed by Other: nothing moved, and the moves the agent may make now.
 * @param {WaitFlow} state @param {ProjectRules} rules @returns {string} */
function otherNote(state, rules) {
  const issue = JSON.stringify(state.issue);
  const moves = allowedMoves(state).map(
    (to) => `{op:"flow", issue:${issue}, to:${JSON.stringify(to)}} (${moveOption(state, to, rules).label})`, // prettier-ignore
  );
  return `Other: nothing was moved, approved or saved. ${issueLabel(state.issue)} is still at Waiting for the owner; its wait is answered. Act on the owner's words now: make one of these moves: ${moves.join("; ")}; or ask him again with the ask tool.`; // prettier-ignore
}

/** The owner's click on option `text` of the open wait `card`: a rejected P0's card (p0Pick), else
 * "Merge as it is" (acceptOf), else the move it names (recordPick).
 * @param {{ list: Task[], open: Task, card: Task, state: WaitFlow, text: string }} at
 * @param {ProjectRules} rules @param {string} now */
function optionPick(at, rules, now) {
  const { list, open, card, state, text } = at;
  const picked = pickedMove(state, text, rules);
  return (
    p0Pick(at, rules, now) ??
    acceptOf(list, state, card, picked) ??
    recordPick(list, open, card, state, text, picked)
  );
}

/** The owner's pick on the card of a rejected P0 (#162), saved on the finding the CARD shows
 * (p0Answer, its `rejectedP0`) with the card done; a stale card is closed with why, nothing saved.
 * A rejected P0 still waits (or the card was stale on another review): the next card opens, the
 * issue stays waiting, no move. Else the wait answered and exactly one move, to Fix (back at
 * Publish first, so the Publish → Fix move counts one round of the same budget) when anything is
 * open or sent to Fix, else back to Publish, where the next publish call posts the "rejected"
 * receipt. `info` is what the orchestrator is told. Undefined for any other pick.
 * Whether the card is a P0 card is read from the card (isP0Card), never from the current review.
 * When the next card cannot open (#350), nothing is saved: the old card stays open and the error says why.
 * @param {{ list: Task[], open: Task, card: Task, state: WaitFlow, text: string }} pick
 * @param {ProjectRules} rules @param {string} now
 * @returns {{ list: Task[], error?: string, info?: string, move?: { issue: string, to: string } } | undefined} */
function p0Pick({ list, open, card, state, text }, rules, now) {
  const res = isP0Card(card) ? p0Answer(reviewOf(state), card.rejectedP0, text) : undefined;
  if (!res) return undefined;
  /** @type {Task["status"]} */
  const done = "done";
  const kept = res.review ? { ...state, review: res.review } : state;
  const answered = res.step === "card" ? { ...kept, wait: undefined } : answerWait(kept, card.id).state; // prettier-ignore
  if (!answered) return { list, error: `answer refused: ${card.id} is no longer the open wait card of ${issueLabel(state.issue)}; nothing changed.` }; // prettier-ignore
  const flow = res.step === "fix" ? (move(answered, "publish").state ?? answered) : answered;
  if (res.step === "card") delete flow.wait;
  const note = res.stale ? { note: p0Told(res, text, state.issue).said } : {};
  const next = list.map((t) => {
    if (t.id === open.id) return { ...t, flow };
    return t.id === card.id ? { ...t, answer: text.slice(0, 1000), status: done, ...note } : t;
  });
  if (res.step === "card") {
    const carded = withWaitCard(next, state.issue, now, card.agent, undefined, rules, card.askedBy); // prettier-ignore
    if (!carded.card) return { list, error: `answer refused: the next card of ${issueLabel(state.issue)} did not open: ${carded.refusal ?? "no card was made."} Your answer was not saved and ${card.id} is still open.` }; // prettier-ignore
    const opened = { card: carded.card, forP0: !!nextP0(reviewOf(flow)) };
    return { list: carded.list, info: p0Told(res, text, state.issue, opened).info };
  }
  const info = p0Told(res, text, state.issue).info;
  return { list: next, move: { issue: state.issue, to: res.step }, info };
}

/** The owner's pick recorded in one write: the card done with `answer`, the flow's `wait` answered
 * (answerWait); `move` the move it names (ownerWaitAnswer).
 * @param {Task[]} list @param {Task} open @param {Task} card @param {WaitFlow} state
 * @param {string} text @param {{ issue: string, to: string } | undefined} picked */
function recordPick(list, open, card, state, text, picked) {
  const res = answerWait(state, card.id);
  if (!res.state) return { list, error: res.error };
  const flow = res.state;
  /** @type {Task["status"]} */
  const done = "done";
  const next = list.map((t) => {
    if (t.id === open.id) return { ...t, flow };
    return t.id === card.id ? { ...t, answer: text.slice(0, 1000), status: done } : t;
  });
  return { list: next, move: picked };
}

/** The pick of "Merge as it is" (#164), or "Do not merge" (#189, `decline`): `accept` for the
 * caller, the list unchanged (the card stays open, nothing moves), with the head, counts and
 * develop → main pull request the CARD shows; with `why` when the flow's kept review is no longer
 * the card's (cardShows), so nothing is accepted. Undefined for any other pick or when the wait
 * holds no review.
 * @param {Task[]} list @param {WaitFlow} state @param {Task} card
 * @param {{ to: string } | undefined} picked */
function acceptOf(list, state, card, picked) {
  const decline = picked?.to === DECLINE_REVIEW;
  const review = picked?.to === ACCEPT_REVIEW || decline ? reviewOf(state) : undefined;
  if (!review) return undefined;
  const shown = card.reviewed ?? review;
  const why = cardShows(card, review) ? {} : { why: "the review changed since this card was made" }; // prettier-ignore
  const more = decline ? { decline: /** @type {const} */ (true) } : {};
  const accept = { issue: state.issue, card: card.id, ...reviewedOf(shown), ...more, ...why };
  const short = shown.head.slice(0, 12);
  const info = decline ? `Do not merge: ${issueLabel(state.issue)} declines commit ${short}.` : `Merge as it is: ${issueLabel(state.issue)} accepts the findings on commit ${short}.`; // prettier-ignore
  return { list, accept, info };
}

/** The owner's acceptance (#164) on the board, before its move: in one list, the card done with
 * "Merge as it is" and the wait answered; the move back to Publish is the store's (tasks-store.js
 * ownerMove, tasks-store.review.js). Refused, the list unchanged, when the card is no longer the
 * open card of the wait, or (without `why`) when the kept review is no longer the card's.
 * With `why` (the card no longer matches the review or the pull request) nothing is accepted: the
 * card is closed with `why` as its note and the kept review is cleared, so the publish tool
 * reviews the current commit again. A develop → main review (#189, `mainPr`) is cleared on every
 * answer: its receipt on that pull request is the record, not the issue's kept review.
 * @param {Task[]} list @param {AcceptPick} accept @param {string} [why]
 * @returns {{ list: Task[], error?: string }} */
export function acceptedPick(list, accept, why) {
  const { open, state } = openFlowOf(list, accept.issue);
  const label = pickLabel(accept);
  const refused = { list, error: `${label} was not recorded: card ${accept.card} is no longer the open card of the review of ${issueLabel(accept.issue)} on commit ${accept.head.slice(0, 12)}; nothing changed.` }; // prettier-ignore
  const card = openWaitCard(list, accept.issue);
  if (!open || !state || card?.id !== accept.card) return refused;
  if (!why && !(cardShows(card, reviewOf(state)) && cardShows(card, accept))) return refused;
  const answered = answerWait(state, accept.card).state;
  if (!answered) return refused;
  const flow = { ...answered };
  if (why || accept.mainPr) delete flow.review;
  /** @type {Task["status"]} */
  const done = "done";
  const note = why ? { note: `Nothing was ${accept.decline ? "declined" : "accepted"}: ${why}.` } : {}; // prettier-ignore
  const next = list.map((t) => {
    if (t.id === open.id) return { ...t, flow };
    return t.id === accept.card ? { ...t, answer: label, status: done, ...note } : t;
  });
  return { list: next };
}

/** The move of the option labelled `text` on the wait card of `state` (waitOptions), or undefined
 * (an option of a card from before #153). @param {WaitFlow} state @param {string} text
 * @param {ProjectRules} rules */
function pickedMove(state, text, rules) {
  const to = waitOptions(state, rules).find((o) => o.label === text)?.to;
  return to ? { issue: state.issue, to } : undefined;
}
