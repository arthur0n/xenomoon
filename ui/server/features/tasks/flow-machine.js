/**
 * The flow of one issue as a pure state machine: twelve steps, seven waiting states and
 * DONE (plugin/docs/flow/README.md). No file access and no store: the caller keeps the
 * FlowState and asks this module where it may go next. Every move comes from FLOW_TABLE;
 * a refused move returns `{ error }` that names where the issue is and what is allowed.
 */

import { blockedLine } from "./flow-blocked.js";
import { canonicalIssue } from "../../../lib/flow-key.js";
import { issueLabel, parseIssueRef } from "../../../lib/issue-ref.js";
import { proofRunCarry } from "./proof-run.carry.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {"triage" | "fix" | "prFix"} Counter */
/** @typedef {string | { to: string, count?: Counter, redesign?: boolean }} Edge */
/** @typedef {{ to: string, count?: Counter, redesign?: boolean }} Move */
/** @typedef {{ state?: FlowState, error?: string, done?: boolean }} MoveResult */
/** The card the owner answers to end a stay in Waiting for the owner (#112 R11). `card`: the id of
 * the board question task the store opened on entering; `answered` is set through answerWait when
 * the owner's answer on it is recorded (tasks-store.wait.js ownerWaitAnswer). `other` (#288): the
 * answer was Other, his `words`, and the `session` they were sent to. Leaving the state drops it.
 * @typedef {{ card: string, answered?: boolean, other?: import("../../../lib/types.js").WaitOther }} WaitCard */
/** The adopt card's ask (#221, tasks-store.wait.adopt.js): the open pull requests into `target`
 * that cite the issue, the How far stops the card offers and, once the owner picked one, `said`.
 * @typedef {{ target: string, prs: { number: number, title: string, headRefName: string }[], stops: string[], said?: string }} AdoptAsk */
/** A FlowState with the fields of #112 R11: `wait` (WaitCard) and `reworked` (build → waiting for
 * the owner → design was used; allowed once per issue); `adoptAsk` (waiting-owner only, every move
 * drops it; FlowState `adopted` is set from it by the adopt pick's move to Publish, #221, adoptCarry).
 * @typedef {FlowState & { wait?: WaitCard, reworked?: boolean, adoptAsk?: AdoptAsk }} WaitFlow */

export const STEP_IDS = Object.freeze([
  "screening",
  "direction",
  "triage",
  "contract",
  "design",
  "plan",
  "build",
  "review",
  "fix",
  "commit",
  "publish",
  "proof",
]);
export const WAITING_IDS = Object.freeze([
  "needs-information",
  "waiting-owner",
  "waiting-issue",
  "ready-not-committed",
  "ready-not-published",
  "waiting-proof",
  "proof-failed",
]);
/** Waiting for another issue (#153): `waitsFor` names it, `from` the step left. Not an owner stop,
 * no card; the issue goes back to `from` in the write in which `waitsFor` reaches Waiting for the
 * proof or Done (flow-task.js releaseWaiting). */
export const WAITING_ISSUE = "waiting-issue";
export const DONE = "done";
export const FLOW_IDS = Object.freeze([...STEP_IDS, ...WAITING_IDS, DONE]);
/** The only states where a question to the owner is allowed (README.md, "The owner stops, and nothing else").
 * Proof failed is none (#241): a failed proof goes on to Fix and the owner gets a notice. */
export const OWNER_STOPS = Object.freeze([
  "direction",
  "design",
  "needs-information",
  "waiting-owner",
  "ready-not-committed",
  "ready-not-published",
]);

/** @type {Readonly<Record<string, string>>} */
export const DISPLAY_NAMES = Object.freeze({
  screening: "Screening",
  direction: "Direction",
  triage: "Triage",
  contract: "Contract",
  design: "Design",
  plan: "Plan",
  build: "Build",
  review: "Review",
  fix: "Fix",
  commit: "Commit",
  publish: "Publish",
  proof: "Proof",
  "needs-information": "Needs information",
  "waiting-owner": "Waiting for the owner",
  "waiting-issue": "Waiting issue",
  "ready-not-committed": "Ready, not committed",
  "ready-not-published": "Ready, not published",
  "waiting-proof": "Waiting for the proof",
  "proof-failed": "Proof failed",
  done: "Done",
});

/** Counted returns from Direction to Triage per issue (direction.md); the first visit from
 * Screening is not counted (#213). */
export const TRIAGE_LIMIT = 2;
/** Fix rounds per Codex review step (#217, fix.md): the code review count `fix` and the PR review
 * count `prFix` each stop at their own limit. */
export const FIX_LIMIT = 3;
/** @type {Readonly<Record<Counter, number>>} */
export const LIMITS = Object.freeze({ triage: TRIAGE_LIMIT, fix: FIX_LIMIT, prFix: FIX_LIMIT });
/** The limit of `counter` for this issue: LIMITS, plus for the PR review count the rounds the owner
 * granted on the wait card of a Publish review (#164, `fixGranted`, raised only by tasks-store.js pickMove).
 * @param {FlowState} state @param {Counter} counter @returns {number} */
export const limitOf = (state, counter) =>
  LIMITS[counter] + (counter === "prFix" ? (state.fixGranted ?? 0) : 0);
/** Where a counted move over its limit leaves the issue. @type {Readonly<Record<Counter, string>>} */
const FORCED = Object.freeze({
  triage: "needs-information",
  fix: "waiting-owner",
  prFix: "waiting-owner",
});
/** How a refusal names each count. @type {Readonly<Record<Counter, string>>} */
const COUNT_NAMES = Object.freeze({ triage: "triage", fix: "fix", prFix: "PR fix" });
/** How Fix was entered (#217, `fixBy`): by the code review count, the PR review count, or free.
 * @type {Readonly<Record<string, "code" | "pr">>} */
const FIX_BY = Object.freeze({ fix: "code", prFix: "pr" });

/** The row entry "go back to the step or state recorded in `from`". */
const RETURN = "<from>";
const W = "waiting-owner";
const I = WAITING_ISSUE;

/**
 * Every allowed move. A string is a plain move; `count` raises that counter (refused
 * over its limit, limitOf); `redesign` is fix → design, allowed only at the last fix round and once.
 * RETURN goes back to `from`; from waiting-owner, RETURN_EXTRA[from] is also open.
 * @type {Readonly<Record<string, ReadonlyArray<Edge>>>}
 */
export const FLOW_TABLE = Object.freeze({
  // Triage runs on every issue before Direction (#213): the first visit is a plain move, not counted.
  screening: ["triage", "needs-information", W, I],
  direction: [{ to: "triage", count: "triage" }, "contract", "needs-information", W, I],
  triage: ["direction", W, I],
  // → Proof from Contract and Design (#340): only the main session's own move, in a project built
  // outside the hub, with a written contract and the commit on main (flow-task.outside.js outsideGate).
  contract: ["design", W, I, "proof"],
  design: ["plan", W, I, "proof"],
  // Every step after Design may go back to Design on the owner's word (#153): the move drops what
  // flow-machine.drops.js says, and the tasks tool makes it only with `confirmed: true`.
  // Accepted limit: a board made before flow version 2 asks no fresh Design approval after the return; it is finished or re-created, not migrated.
  // → Proof from Plan, Build and Ready, not published: an outside landing (#191), refused unless
  // flowRules' outsideCheck passes (Plan and Build → Proof only in a project built outside the hub).
  plan: ["build", W, I, "design", "proof"],
  build: ["review", W, I, "design", "proof"],
  review: [{ to: "fix", count: "fix" }, "commit", "ready-not-committed", W, I, "design"],
  fix: [
    { to: "fix", count: "fix" },
    "commit",
    "ready-not-committed",
    // Before the plain move below, so the round-3 redesign still marks `redesigned`.
    { to: "design", redesign: true },
    W,
    I,
    "design",
    // Work built outside the hub waits at Fix for its new commit (#241): its landing moves it to
    // Proof, refused unless flowRules' outsideCheck passes, only in a project built outside the hub.
    "proof",
  ],
  // A fix not caused by a Codex review is not counted and never refused (#217): Commit, Ready, not
  // published and Proof failed → Fix are plain moves.
  commit: ["publish", "fix", W, I, "design"],
  // A serious finding of the pull-request review sends the issue back to Fix (#105 R15a): one
  // round of the PR review count, only with its review kept (#217, countOf); without one (a CI
  // failure, a conflict) the move is free.
  publish: ["waiting-proof", "ready-not-published", { to: "fix", count: "prFix" }, W, I, "design"],
  proof: [DONE, "proof-failed", "waiting-proof", W, I, "design"],
  "needs-information": [RETURN],
  "waiting-owner": [RETURN],
  // By hand only back to `from`; the release (flow-task.js releaseWaiting) makes the same move.
  [I]: [RETURN],
  // The issue's stop is "no commit": the change waits uncommitted until the owner's word.
  "ready-not-committed": ["commit"],
  // Back to Fix on the owner's word (#191): free, no Codex review sent it (#217).
  "ready-not-published": ["publish", "proof", "fix"],
  "waiting-proof": ["proof"],
  "proof-failed": ["fix", W],
  // Done's one exit (#232): a failed proof recorded on the closed issue. The store makes it only when
  // the newest proof comment says failed (tasks-store.reopen.js), and clears the objective's done mark.
  done: ["proof-failed"],
});

/** From waiting-owner, the plain moves open besides the return to `from` (build.md:13:
 * the work no longer fits the Design, so on the owner's word it goes back to Design; the
 * same from Plan, #123 Tech design 7). From Contract, Proof on the owner's pick (#219): an issue
 * with no code but a production check; the store reads its Proof line first (tasks-store.proof-only.js).
 * From Proof, Proof failed (#241): where production belongs to another team the owner confirms it on
 * the card, and "Go to Proof failed" is his word that it does not work. */
const RETURN_EXTRA = Object.freeze(
  /** @type {Record<string, readonly string[]>} */ ({
    contract: Object.freeze(["proof"]),
    proof: Object.freeze(["proof-failed"]),
    plan: Object.freeze(["design"]),
    build: Object.freeze(["design"]),
  }),
);

/** Entering one of these records `from`; leaving any state clears it. */
const HOLDS_FROM = new Set(["needs-information", "waiting-owner", I]);

/** Whether the move from `from` to `to` is a new entry into Fix (#217): a move into Fix from any
 * state but a wait (a return from a wait goes on with the same attempt, F10, F13).
 * @param {string} from @param {string} to @returns {boolean} */
export const entersFix = (from, to) => to === "fix" && !HOLDS_FROM.has(from);

/** @param {string} id */
const nameOf = (id) => DISPLAY_NAMES[id] ?? id;

export { canonicalIssue }; // the issue key rule lives in ui/lib/flow-key.js (#179)

/** The count Fix was entered by (#217, F11): `fix` for the code review (and a flow with no `fixBy`),
 * `prFix` for the PR review; none for a free entry. @param {FlowState} state @returns {Counter | undefined} */
const enteredBy = (state) =>
  state.fixBy === "free" ? undefined : state.fixBy === "pr" ? "prFix" : "fix";

/** The round-3 redesign: at the last round of the count Fix was entered by, once.
 * @param {FlowState} state */
function canRedesign(state) {
  const c = enteredBy(state);
  return !!c && (state[c] ?? 0) === limitOf(state, c) && !state.redesigned;
}

/** Build → waiting for the owner → design was used once already (#112 decision 2).
 * @param {WaitFlow} state */
const reworkUsed = (state) => state.from === "build" && state.reworked === true;

/** What can enter waiting-owner / needs-information per FLOW_TABLE: the only valid `from`
 * (Ready, not published: an issue that waited from it before #217 made its move to Fix free). */
const ORIGINS = new Set([...STEP_IDS, "proof-failed", "ready-not-published"]);

/** Waiting for the owner → Publish (#221): open only once the owner picked a How far on the adopt
 * card (`adoptAsk.said`, set by tasks-store.wait.adopt.js adoptPick); for any other caller it is
 * no move. @param {WaitFlow} state @returns {string[]} */
const adoptMove = (state) => (state.at === W && state.adoptAsk?.said ? ["publish"] : []);

/** The row of `state.at` in FLOW_TABLE; on the small route (#324) Contract goes to Build in place
 * of Design: no Design and no Plan. @param {FlowState} state @returns {ReadonlyArray<Edge>} */
const rowOf = (state) =>
  state.at === "contract" && state.route === "small"
    ? ["build", W, I, "proof"]
    : (FLOW_TABLE[state.at] ?? []);

/** The moves open from `state` right now. @param {FlowState} state @returns {Move[]} */
function movesOf(state) {
  return rowOf(state).flatMap((e) => {
    if (e !== RETURN) return [typeof e === "string" ? { to: e } : e];
    // A state read from a hand-written title (fromLegacyTitle) has no `from`: the origin
    // was never recorded, so any step is accepted as the return target, once. An origin
    // that could never enter a waiting state (e.g. "done") counts as not recorded.
    if (!state.from || !ORIGINS.has(state.from)) return STEP_IDS.map((to) => ({ to }));
    const extra = state.at === W && !reworkUsed(state) ? (RETURN_EXTRA[state.from] ?? []) : [];
    return [state.from, ...extra, ...adoptMove(state)].map((to) => ({ to }));
  });
}

/** The ids `move(state, …)` accepts now (a counted move may still hit its budget).
 * @param {FlowState} state @returns {string[]} */
export function allowedMoves(state) {
  const ids = movesOf(state)
    .filter((m) => !m.redesign || canRedesign(state))
    .map((m) => m.to);
  return [...new Set(ids)];
}

/** `Design`, `Waiting for the owner (from Build)`, `Waiting issue #12 (from Build)`.
 * @param {FlowState} state @returns {string} */
export function where(state) {
  const from = state.from ? ` (from ${nameOf(state.from)})` : "";
  const on = state.at === I && state.waitsFor ? ` ${issueLabel(state.waitsFor)}` : "";
  return `${nameOf(state.at)}${on}${from}`;
}

/** @param {FlowState} state @param {string} to @returns {MoveResult} */
function refuse(state, to) {
  const allowed = allowedMoves(state);
  const why =
    to === "design" && state.at === W && reworkUsed(state)
      ? ` Build → waiting for the owner → design is allowed once per issue, and ${issueLabel(state.issue)} used it.`
      : "";
  return {
    error: `move to "${to}" refused: ${issueLabel(state.issue)} is at ${where(state)}.${why} Allowed: ${allowed.join(", ") || "none"}.`,
  };
}

/** @param {FlowState} state @param {Counter} counter @returns {MoveResult} */
function overBudget(state, counter) {
  const used = `${COUNT_NAMES[counter]} budget is used (${state[counter]}/${limitOf(state, counter)})`; // prettier-ignore
  /** @type {WaitFlow} */
  const forced = { ...state, at: FORCED[counter], from: state.at };
  dropCardAnswers(forced); // a yes holds only at its step (#333)
  // The wait card's why (#230): another round needs the owner's word.
  if (forced.at === W) forced.waitWhy = `The ${used}; another round needs the owner's word.`;
  return {
    state: forced,
    error: `move refused: the ${used}. ${issueLabel(state.issue)} now waits in ${where(forced)}.`,
  };
}

/** The new entries into Fix that keep `sentToFix`: a further round of the same Publish fix. */
const KEEPS_SENT = new Set(["fix", "commit"]);

/** `sentToFix` of the move `m` out of `state` (#162): Publish → Fix with a review saves its head and
 * findings (the text, and its findings with ids and rejections as `list` when it has them); any
 * other move out of Publish, and a new entry into Fix from elsewhere (Review, Ready, not published,
 * Proof failed; entersFix) drops it (`null`); every other move, a return from a wait too, keeps
 * what is there (`undefined`).
 * @param {FlowState} state @param {Move} m @returns {import("../../../lib/types.js").SentToFix | null | undefined} */
function sentToFixOf(state, m) {
  if (state.at === "publish" && m.to === "fix" && state.review) {
    const { head, text, findings, repo, pr } = state.review;
    return { head, findings: text, ...(findings ? { list: structuredClone(findings) } : {}), ...(repo ? { repo } : {}), ...(pr ? { pr } : {}) }; // prettier-ignore
  }
  if (state.at === "publish" || (entersFix(state.at, m.to) && !KEEPS_SENT.has(state.at))) return null; // prettier-ignore
  return undefined;
}

/** @param {FlowState} state @param {Move} m @returns {FlowState} */
function enter(state, m) {
  /** @type {WaitFlow} */
  const next = { ...state, at: m.to };
  delete next.from;
  delete next.wait;
  delete next.waitWhy;
  delete next.blocked;
  delete next.waitsFor;
  delete next.acceptKnown; // the known-problems mark lives on its wait only (#240)
  if (state.at === W && state.from === "build" && m.to === "design") next.reworked = true;
  routeCarry(state, m, next);
  if (m.count) next[m.count] = (state[m.count] ?? 0) + 1;
  // How Fix was entered (#217): set on a new entry, kept on a wait return.
  if (entersFix(state.at, m.to)) next.fixBy = (m.count ? FIX_BY[m.count] : undefined) ?? "free";
  // The reviewed head and findings are kept BEFORE the review goes (#162, sentToFixOf).
  const sent = sentToFixOf(state, m);
  if (sent) next.sentToFix = sent;
  else if (sent === null) delete next.sentToFix;
  // A new entry into Fix answers the Publish review the owner saw (#164): its findings go.
  if (entersFix(state.at, m.to)) delete next.review;
  if (m.redesign) next.redesigned = true;
  if (HOLDS_FROM.has(m.to)) next.from = state.at;
  dropCardAnswers(next); // then only the return to the step sets an answer again
  packageCarry(state, m, next);
  recordsCarry(state, m, next);
  adoptCarry(state, m, next);
  proofRunCarry(state, m.to, next); // the proof run (#241)
  return next;
}

/** The adopt card across move `m` (#221): every move drops the card's ask; the move to Publish made
 * by the owner's pick (`adoptAsk.said`) sets `adopted` to the pull requests that card listed (the
 * ones the owner saw), which stays on the flow for Publish to read, across its waits and repairs;
 * a return to Design drops it (flow-machine.drops.js), and so does the exit of Publish (entering
 * Waiting for the proof, Proof or Done): the adoption is finished, a later Publish is a normal one.
 * @param {WaitFlow} state @param {Move} m @param {WaitFlow} next */
function adoptCarry(state, m, next) {
  delete next.adoptAsk;
  if (ADOPT_ENDS.has(m.to)) delete next.adopted;
  const ask = state.at === W && m.to === "publish" ? state.adoptAsk : undefined;
  if (ask?.said) next.adopted = ask.prs.map((p) => p.number);
}

/** A return to Design (on the owner's word) ends the small route (#324): today's path from there.
 * @param {FlowState} state @param {Move} m @param {FlowState} next */
function routeCarry(state, m, next) {
  if (m.to === "design" && state.route === "small") delete next.route;
}

/** The states past Publish whose entry ends an adoption (adoptCarry). */
const ADOPT_ENDS = new Set(["waiting-proof", "proof", DONE]);

/** The asks and the owner's answers of the package card (#179) and the record card (#333): they
 * hold only while the issue stays at its step, so every path that changes the step drops them
 * (enter's carries, overBudget). @param {WaitFlow} next */
export function dropCardAnswers(next) {
  for (const k of /** @type {const} */ (["packageAsk", "packageYes", "packageNo", "recordsAsk", "recordsYes", "recordsNo"])) delete next[k]; // prettier-ignore
  // The parts card (#345, tasks-store.wait.parts.js): its answer holds only back at Publish, where
  // the pick lands; it names its commit, so a new commit asks again. Any other step drops it.
  const parts = /** @type {{ partsAsk?: { said?: string } }} */ (next);
  if (!(parts.partsAsk?.said && next.at === "publish")) delete parts.partsAsk;
}

/** The owner's answer on a package wait card (#179) across move `m`: every move clears the asked
 * change and both answers; only the return of that wait to the step it was asked from, with the
 * owner's pick on it (`packageAsk.said`), sets `packageYes` or `packageNo`.
 * @param {WaitFlow} state @param {Move} m @param {WaitFlow} next */
function packageCarry(state, m, next) {
  const ask = state.at === W && m.to === state.from ? state.packageAsk : undefined;
  if (!ask?.said) return;
  next[ask.said === "yes" ? "packageYes" : "packageNo"] = { command: ask.command, cwd: ask.cwd };
}

/** The owner's answer on a record card (#333) across move `m`, as packageCarry: every move clears
 * the asked change and both answers; only the return of that wait to its step, with the owner's
 * pick on it (`recordsAsk.said`), sets `recordsYes` or `recordsNo`.
 * @param {WaitFlow} state @param {Move} m @param {WaitFlow} next */
function recordsCarry(state, m, next) {
  const ask = state.at === W && m.to === state.from ? state.recordsAsk : undefined;
  if (!ask?.said) return;
  next[ask.said === "yes" ? "recordsYes" : "recordsNo"] = { command: ask.command, cwd: ask.cwd };
}

/**
 * One move of the flow. Table move → `{ state }` (`done: true` too when it reaches DONE).
 * Refused → `{ error }`; over a budget → `{ error, state }` with the forced waiting state.
 * @param {FlowState} state @param {string} to @returns {MoveResult}
 */
export function move(state, to) {
  if (!FLOW_IDS.includes(to))
    return { error: `move to "${to}" refused: unknown id. Valid ids: ${FLOW_IDS.join(", ")}.` };
  const s = splitOld(state);
  // An issue closed on GitHub before Contract (#215): the store marks `closedFrom` only once it
  // read the issue CLOSED, and only that mark opens Done before Proof. It is no delivery.
  const early = to === DONE && !!s.closedFrom && s.closedFrom === closedStep(s);
  const found = early
    ? { to }
    : movesOf(s).find((x) => x.to === to && (!x.redesign || canRedesign(s)));
  // Otherwise only Proof closes an issue, however the target was reached (README.md: "Only Proof").
  if (!found || (to === DONE && s.at !== "proof" && !early)) return refuse(s, to);
  const m = countOf(s, found);
  if (m.count && (s[m.count] ?? 0) >= limitOf(s, m.count)) return overBudget(s, m.count);
  const next = enter(s, m);
  return to === DONE ? { state: next, done: true } : { state: next };
}

/** The steps an issue closed on GitHub may leave for Done before Contract (#215). */
const CLOSE_EARLY = new Set(["screening", "direction"]);

/** The step before Contract `state` would leave for an early Done (#215): Screening or Direction,
 * or the one Waiting for the owner was entered from; undefined anywhere else.
 * @param {FlowState} state @returns {"screening" | "direction" | undefined} */
export function closedStep(state) {
  const step = state.at === W ? state.from : state.at;
  return step && CLOSE_EARLY.has(step) ? /** @type {"screening" | "direction"} */ (step) : undefined; // prettier-ignore
}

/** A flow from before #217 has no `prFix` and one shared `fix` for every kind of fix: at its next
 * move that total goes to `fixOld` (history, shown) and both counts start at 0 (F9).
 * @param {FlowState} state @returns {FlowState} */
function splitOld(state) {
  if (state.prFix !== undefined) return state;
  const old = state.fix > 0 ? { fixOld: state.fix } : {};
  return { ...state, fix: 0, prFix: 0, ...old };
}

/** The move as counted: Publish → Fix spends the PR review count only with its review kept (the
 * findings that sent it); without one it is free (#217). @param {FlowState} state @param {Move} m
 * @returns {Move} */
function countOf(state, m) {
  if (m.count !== "prFix" || state.review) return m;
  return { to: m.to };
}

/**
 * Why op "flow" may not take the issue out of Waiting for the owner to `to`, or undefined
 * (#112 decision 2): leaving needs the owner's answer on the wait card (answerWait).
 * Pure: the store asks it before the move and opens the card when none is open.
 * @param {WaitFlow} state @param {string} to @returns {string | undefined} */
export function waitRefusal(state, to) {
  if (state.at !== W || to === W || state.wait?.answered === true) return undefined;
  const on = state.wait ? `card ${state.wait.card}` : "a wait card, and none is open";
  return `move to "${to}" refused: ${issueLabel(state.issue)} is at ${where(state)} and leaves it only after the owner's answer on ${on}. Wait for that answer; do not ask in plain text.`;
}

/**
 * The owner's answer on the wait card `card` (#112 R11c): the store calls it once that answer is
 * the owner's (the page's task_update, tasks-store.wait.js ownerWaitAnswer). Accepted once, only
 * for the open, unanswered wait card of a state in Waiting for the owner.
 * @param {WaitFlow} state @param {string} card
 * @returns {{ state?: WaitFlow, error?: string }} */
export function answerWait(state, card) {
  const head = `answer on card ${card} refused: ${issueLabel(state.issue)}`;
  if (state.at !== W || !state.wait)
    return { error: `${head} is at ${where(state)} with no open wait card.` };
  if (state.wait.card !== card)
    return { error: `${head} waits on card ${state.wait.card}, not on ${card}.` };
  if (state.wait.answered) return { error: `${head} already has the owner's answer on it.` };
  return { state: { ...state, wait: { card, answered: true } } };
}

/**
 * A new flow. No `to` (or "screening") → Screening; another step → that step with
 * `placed` (an issue worked before the flow). A waiting state or DONE is refused. `issue` is a
 * key resolved by the caller: digits, or a repo key (`x#12`, #265) kept as its key.
 * @param {string | number} issue @param {string} [to] @returns {MoveResult}
 */
export function start(issue, to = "screening") {
  const ref = parseIssueRef(issue);
  const key = ref?.repo ? ref.key : canonicalIssue(issue);
  if (!key) return { error: `start refused: issue "${issue}" is not a number.` };
  if (!STEP_IDS.includes(to))
    return {
      error: `start refused: "${to}" is not a step. An issue starts at one of: ${STEP_IDS.join(", ")}.`,
    };
  /** @type {FlowState} */
  const state = { issue: key, at: to, triage: 0, fix: 0, prFix: 0 };
  if (to !== "screening") state.placed = to;
  // Placed at Triage: the first visit, not counted (only returns from Direction count, #213).
  // Placed at Fix: being there is the first round (of the code review).
  if (to === "fix") state.fix = 1;
  if (to === "fix") state.fixBy = "code";
  return { state };
}

/** How many characters of a blocked record's text the title shows. */
export const BLOCKED_TITLE_MAX = 80;

/** "blocked: <text>" cut to BLOCKED_TITLE_MAX characters of text, on one line and with no "·"
 * (the title's separator, which fromLegacyTitle splits on); "" when not blocked.
 * @param {FlowState} state @returns {string} */
function blockedPart(state) {
  const line = blockedLine(state);
  if (!line) return "";
  const text = line.slice("blocked: ".length).replace(/·/g, "-").replace(/\s+/g, " ").trim();
  const cut =
    text.length > BLOCKED_TITLE_MAX ? `${text.slice(0, BLOCKED_TITLE_MAX - 1).trimEnd()}…` : text;
  return `blocked: ${cut}`;
}

/** The count parts after `fix n/3` (#217): `PR fix n/3` once the PR review count is used or
 * raised, `free fix` while in a Fix entered free (or waiting from it), `earlier fixes n` on a
 * flow split from before #217. Shared by the title and the tasks tool's status line.
 * @param {FlowState} state @returns {string[]} */
export function fixParts(state) {
  const pr = state.prFix ?? 0;
  const parts = pr > 0 || state.fixGranted ? [`PR fix ${pr}/${limitOf(state, "prFix")}`] : [];
  const inFix = state.at === "fix" || state.from === "fix";
  if (inFix && state.fixBy === "free") parts.push("free fix");
  if (state.fixOld) parts.push(`earlier fixes ${state.fixOld}`);
  return parts;
}

/** How Fix was entered, in words (#217, `fixBy`). */
const BY_WORDS = Object.freeze({
  code: "the code review",
  pr: "the PR review",
  free: "a free move (no count)",
});

/** The fix counts of the tasks tool's status line (#217): both counts always, how Fix was entered
 * while in Fix (or waiting from it), and the earlier fixes of a split old flow:
 * `fix 1/3, PR fix 0/3, Fix entered by the code review, earlier fixes 2`.
 * @param {FlowState} state @returns {string} */
export function countsText(state) {
  const parts = [
    `fix ${state.fix}/${limitOf(state, "fix")}`,
    `PR fix ${state.prFix ?? 0}/${limitOf(state, "prFix")}`,
  ];
  const inFix = state.at === "fix" || state.from === "fix";
  if (inFix && state.fixBy) parts.push(`Fix entered by ${BY_WORDS[state.fixBy]}`);
  if (state.fixOld) parts.push(`earlier fixes ${state.fixOld}`);
  return parts.join(", ");
}

/** `#84 · Design[ · blocked: <text>] · triage 1/2 · fix 0/3[ · PR fix 1/3][ · free fix][ · earlier fixes n][ · placed at Review]`;
 * a repo-keyed issue (#265) opens with its key, `x#84 · Design · …`.
 * @param {FlowState} state */
export function title(state) {
  const blocked = blockedPart(state);
  const parts = [
    issueLabel(state.issue),
    where(state),
    ...(blocked ? [blocked] : []),
    `triage ${state.triage}/${TRIAGE_LIMIT}`,
    `fix ${state.fix}/${limitOf(state, "fix")}`,
    ...fixParts(state),
  ];
  if (state.placed) parts.push(`placed at ${nameOf(state.placed)}`);
  const skipped = skippedWords(state);
  if (skipped) parts.push(skipped);
  return parts.join(" · ");
}

/** The steps an outside landing skipped (#340, `skippedSteps`), as the row and the tasks tool say
 * them: `code skipped Design, Plan`; "" when none. @param {FlowState} state @returns {string} */
export function skippedWords(state) {
  const steps = state.skippedSteps ?? [];
  return steps.length ? `code skipped ${steps.map(nameOf).join(", ")}` : "";
}

const BY_NAME = new Map(Object.entries(DISPLAY_NAMES).map(([id, n]) => [n.toLowerCase(), id]));
/** @param {string | undefined} n */
const idByName = (n) =>
  BY_NAME.get(
    String(n ?? "")
      .trim()
      .toLowerCase(),
  );

/** @param {string[]} parts @param {RegExp} re */
const readPart = (parts, re) => parts.map((p) => re.exec(p)?.[1]).find((v) => v != null);

/** A hand-written counter: missing, negative or not a whole number → 0; over its limit →
 * the limit. @param {string[]} parts @param {Counter} c */
function readCount(parts, c) {
  const n = Number(readPart(parts, new RegExp(`^${c}\\s+(\\S+?)\\s*\\/`, "i")));
  return Number.isInteger(n) && n > 0 ? Math.min(n, LIMITS[c]) : 0;
}

/** `from` only when the state holds one and the origin could really enter it.
 * @param {string} at @param {string | undefined} name */
function legacyFrom(at, name) {
  const id = idByName(name);
  return HOLDS_FROM.has(at) && id && ORIGINS.has(id) ? id : undefined;
}

/**
 * Reads a title-only flow task written by hand before FlowState existed, e.g.
 * `#84 · Design · triage 1/2 · fix 0/3 · agents 5`. Unknown parts (agents n) are
 * ignored; missing counters read 0. No `#N ·` or an unknown step name → null.
 * @param {string} text @returns {FlowState | null}
 */
export function fromLegacyTitle(text) {
  const [head = "", place = "", ...rest] = String(text ?? "")
    .trim()
    .split(/\s*·\s*/);
  const issue = canonicalIssue(/^#(\d+)$/.exec(head)?.[1]);
  const m = /^(.*?)(?:\s+#(\d+))?(?:\s*\(from\s+(.+)\))?$/i.exec(place);
  const at = idByName(m?.[1]);
  if (!issue || !at) return null;
  /** @type {FlowState} */
  const state = { issue, at, triage: readCount(rest, "triage"), fix: readCount(rest, "fix") };
  const from = legacyFrom(at, m?.[3]);
  if (from) state.from = from;
  const waitsFor = at === I ? canonicalIssue(m?.[2]) : undefined;
  if (waitsFor) state.waitsFor = waitsFor;
  const placed = idByName(readPart(rest, /^placed at\s+(.+)$/i));
  if (placed) state.placed = placed;
  return state;
}
