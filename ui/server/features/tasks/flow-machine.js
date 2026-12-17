/**
 * The flow of one issue as a pure state machine: twelve steps, seven waiting states and
 * DONE (plugin/docs/flow/README.md). No file access and no store: the caller keeps the
 * FlowState and asks this module where it may go next. Every move comes from FLOW_TABLE;
 * a refused move returns `{ error }` that names where the issue is and what is allowed.
 */

import { blockedLine } from "./flow-blocked.js";
import { canonicalIssue } from "../../../lib/flow-key.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {"triage" | "fix"} Counter */
/** @typedef {string | { to: string, count?: Counter, redesign?: boolean }} Edge */
/** @typedef {{ to: string, count?: Counter, redesign?: boolean }} Move */
/** @typedef {{ state?: FlowState, error?: string, done?: boolean }} MoveResult */
/** The card the owner answers to end a stay in Waiting for the owner (#112 R11). `card`: the id of
 * the board question task the store opened on entering; `answered` is set through answerWait when
 * the owner's answer on it is recorded (tasks-store.wait.js ownerWaitAnswer). Leaving the state drops it.
 * @typedef {{ card: string, answered?: boolean }} WaitCard */
/** A FlowState with the fields of #112 R11: `wait` (WaitCard) and `reworked` (build → waiting for
 * the owner → design was used; allowed once per issue).
 * @typedef {FlowState & { wait?: WaitCard, reworked?: boolean }} WaitFlow */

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
/** The only states where a question to the owner is allowed (README.md, "The owner stops, and nothing else"). */
export const OWNER_STOPS = Object.freeze([
  "direction",
  "design",
  "needs-information",
  "waiting-owner",
  "ready-not-committed",
  "ready-not-published",
  "proof-failed",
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

/** Visits to Triage per issue (direction.md:10). */
export const TRIAGE_LIMIT = 2;
/** Fix rounds per issue (fix.md:7). */
export const FIX_LIMIT = 3;
/** @type {Readonly<Record<Counter, number>>} */
export const LIMITS = Object.freeze({ triage: TRIAGE_LIMIT, fix: FIX_LIMIT });
/** The limit of `counter` for this issue: LIMITS, plus for Fix the rounds the owner granted on
 * the wait card of a Publish review (#164, `fixGranted`, raised only by tasks-store.js pickMove).
 * @param {FlowState} state @param {Counter} counter @returns {number} */
export const limitOf = (state, counter) =>
  LIMITS[counter] + (counter === "fix" ? (state.fixGranted ?? 0) : 0);
/** Where a counted move over its limit leaves the issue. @type {Readonly<Record<Counter, string>>} */
const FORCED = Object.freeze({ triage: "needs-information", fix: "waiting-owner" });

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
  screening: ["direction", "needs-information", W, I],
  direction: [{ to: "triage", count: "triage" }, "contract", "needs-information", W, I],
  triage: ["direction", W, I],
  contract: ["design", W, I],
  design: ["plan", W, I],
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
  ],
  commit: ["publish", { to: "fix", count: "fix" }, W, I, "design"],
  // A serious finding of the pull-request review sends the issue back to Fix: one fix round
  // of the same budget (#105 R15a).
  publish: ["waiting-proof", "ready-not-published", { to: "fix", count: "fix" }, W, I, "design"],
  proof: [DONE, "proof-failed", "waiting-proof", W, I, "design"],
  "needs-information": [RETURN],
  "waiting-owner": [RETURN],
  // By hand only back to `from`; the release (flow-task.js releaseWaiting) makes the same move.
  [I]: [RETURN],
  // The issue's stop is "no commit": the change waits uncommitted until the owner's word.
  "ready-not-committed": ["commit"],
  // Back to Fix is one fix round, like a review finding after Publish (#191).
  "ready-not-published": ["publish", "proof", { to: "fix", count: "fix" }],
  "waiting-proof": ["proof"],
  "proof-failed": [{ to: "fix", count: "fix" }, W],
  done: [],
});

/** From waiting-owner, the plain moves open besides the return to `from` (build.md:13:
 * the work no longer fits the Design, so on the owner's word it goes back to Design; the
 * same from Plan, #123 Tech design 7). */
const RETURN_EXTRA = Object.freeze(
  /** @type {Record<string, readonly string[]>} */ ({
    plan: Object.freeze(["design"]),
    build: Object.freeze(["design"]),
  }),
);

/** Entering one of these records `from`; leaving any state clears it. */
const HOLDS_FROM = new Set(["needs-information", "waiting-owner", I]);

/** @param {string} id */
const nameOf = (id) => DISPLAY_NAMES[id] ?? id;

export { canonicalIssue }; // the issue key rule lives in ui/lib/flow-key.js (#179)

/** @param {FlowState} state */
const canRedesign = (state) => state.fix === limitOf(state, "fix") && !state.redesigned;

/** Build → waiting for the owner → design was used once already (#112 decision 2).
 * @param {WaitFlow} state */
const reworkUsed = (state) => state.from === "build" && state.reworked === true;

/** What can enter waiting-owner / needs-information per FLOW_TABLE: the only valid `from`
 * (Ready, not published by its counted move to Fix over the budget, #191). */
const ORIGINS = new Set([...STEP_IDS, "proof-failed", "ready-not-published"]);

/** The moves open from `state` right now. @param {FlowState} state @returns {Move[]} */
function movesOf(state) {
  return (FLOW_TABLE[state.at] ?? []).flatMap((e) => {
    if (e !== RETURN) return [typeof e === "string" ? { to: e } : e];
    // A state read from a hand-written title (fromLegacyTitle) has no `from`: the origin
    // was never recorded, so any step is accepted as the return target, once. An origin
    // that could never enter a waiting state (e.g. "done") counts as not recorded.
    if (!state.from || !ORIGINS.has(state.from)) return STEP_IDS.map((to) => ({ to }));
    const extra = state.at === W && !reworkUsed(state) ? (RETURN_EXTRA[state.from] ?? []) : [];
    return [state.from, ...extra].map((to) => ({ to }));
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
  const on = state.at === I && state.waitsFor ? ` #${state.waitsFor}` : "";
  return `${nameOf(state.at)}${on}${from}`;
}

/** @param {FlowState} state @param {string} to @returns {MoveResult} */
function refuse(state, to) {
  const allowed = allowedMoves(state);
  const why =
    to === "design" && state.at === W && reworkUsed(state)
      ? ` Build → waiting for the owner → design is allowed once per issue, and #${state.issue} used it.`
      : "";
  return {
    error: `move to "${to}" refused: #${state.issue} is at ${where(state)}.${why} Allowed: ${allowed.join(", ") || "none"}.`,
  };
}

/** @param {FlowState} state @param {Counter} counter @returns {MoveResult} */
function overBudget(state, counter) {
  const forced = { ...state, at: FORCED[counter], from: state.at };
  return {
    state: forced,
    error: `move refused: the ${counter} budget is used (${state[counter]}/${limitOf(state, counter)}). #${state.issue} now waits in ${where(forced)}.`,
  };
}

/** The counted entries into Fix that keep `sentToFix`: a further round of the same Publish fix. */
const KEEPS_SENT = new Set(["fix", "commit"]);

/** `sentToFix` of the move `m` out of `state` (#162): Publish → Fix with a review saves its head and
 * findings (the text, and its findings with ids and rejections as `list` when it has them); any
 * other move out of Publish, and a counted entry into Fix from elsewhere (Review, Proof failed),
 * drops it (`null`); every other move keeps what is there (`undefined`).
 * @param {FlowState} state @param {Move} m @returns {import("../../../lib/types.js").SentToFix | null | undefined} */
function sentToFixOf(state, m) {
  if (state.at === "publish" && m.to === "fix" && state.review) {
    const { head, text, findings, repo } = state.review;
    return { head, findings: text, ...(findings ? { list: structuredClone(findings) } : {}), ...(repo ? { repo } : {}) }; // prettier-ignore
  }
  if (state.at === "publish" || (m.count === "fix" && !KEEPS_SENT.has(state.at))) return null;
  return undefined;
}

/** @param {FlowState} state @param {Move} m @returns {FlowState} */
function enter(state, m) {
  /** @type {WaitFlow} */
  const next = { ...state, at: m.to };
  delete next.from;
  delete next.wait;
  delete next.blocked;
  delete next.waitsFor;
  if (state.at === W && state.from === "build" && m.to === "design") next.reworked = true;
  if (m.count) next[m.count] = state[m.count] + 1;
  // The reviewed head and findings are kept BEFORE the review goes (#162, sentToFixOf).
  const sent = sentToFixOf(state, m);
  if (sent) next.sentToFix = sent;
  else if (sent === null) delete next.sentToFix;
  // A new fix round answers the Publish review the owner saw (#164): its findings go.
  if (m.count === "fix") delete next.review;
  if (m.redesign) next.redesigned = true;
  if (HOLDS_FROM.has(m.to)) next.from = state.at;
  packageCarry(state, m, next);
  return next;
}

/** The owner's answer on a package wait card (#179) across move `m`: every move clears the asked
 * change and both answers; only the return of that wait to the step it was asked from, with the
 * owner's pick on it (`packageAsk.said`), sets `packageYes` or `packageNo`.
 * @param {WaitFlow} state @param {Move} m @param {WaitFlow} next */
function packageCarry(state, m, next) {
  delete next.packageAsk;
  delete next.packageYes;
  delete next.packageNo;
  const ask = state.at === W && m.to === state.from ? state.packageAsk : undefined;
  if (!ask?.said) return;
  next[ask.said === "yes" ? "packageYes" : "packageNo"] = { command: ask.command, cwd: ask.cwd };
}

/**
 * One move of the flow. Table move → `{ state }` (`done: true` too when it reaches DONE).
 * Refused → `{ error }`; over a budget → `{ error, state }` with the forced waiting state.
 * @param {FlowState} state @param {string} to @returns {MoveResult}
 */
export function move(state, to) {
  if (!FLOW_IDS.includes(to))
    return { error: `move to "${to}" refused: unknown id. Valid ids: ${FLOW_IDS.join(", ")}.` };
  const m = movesOf(state).find((x) => x.to === to && (!x.redesign || canRedesign(state)));
  // Only Proof closes an issue, however the target was reached (README.md: "Only Proof").
  if (!m || (to === DONE && state.at !== "proof")) return refuse(state, to);
  if (m.count && state[m.count] >= limitOf(state, m.count)) return overBudget(state, m.count);
  const next = enter(state, m);
  return to === DONE ? { state: next, done: true } : { state: next };
}

/**
 * Why op "flow" may not take the issue out of Waiting for the owner to `to`, or undefined
 * (#112 decision 2): leaving needs the owner's answer on the wait card (answerWait).
 * Pure: the store asks it before the move and opens the card when none is open.
 * @param {WaitFlow} state @param {string} to @returns {string | undefined} */
export function waitRefusal(state, to) {
  if (state.at !== W || to === W || state.wait?.answered === true) return undefined;
  const on = state.wait ? `card ${state.wait.card}` : "a wait card, and none is open";
  return `move to "${to}" refused: #${state.issue} is at ${where(state)} and leaves it only after the owner's answer on ${on}. Wait for that answer; do not ask in plain text.`;
}

/**
 * The owner's answer on the wait card `card` (#112 R11c): the store calls it once that answer is
 * the owner's (the page's task_update, tasks-store.wait.js ownerWaitAnswer). Accepted once, only
 * for the open, unanswered wait card of a state in Waiting for the owner.
 * @param {WaitFlow} state @param {string} card
 * @returns {{ state?: WaitFlow, error?: string }} */
export function answerWait(state, card) {
  const head = `answer on card ${card} refused: #${state.issue}`;
  if (state.at !== W || !state.wait)
    return { error: `${head} is at ${where(state)} with no open wait card.` };
  if (state.wait.card !== card)
    return { error: `${head} waits on card ${state.wait.card}, not on ${card}.` };
  if (state.wait.answered) return { error: `${head} already has the owner's answer on it.` };
  return { state: { ...state, wait: { card, answered: true } } };
}

/**
 * A new flow. No `to` (or "screening") → Screening; another step → that step with
 * `placed` (an issue worked before the flow). A waiting state or DONE is refused.
 * @param {string | number} issue @param {string} [to] @returns {MoveResult}
 */
export function start(issue, to = "screening") {
  const key = canonicalIssue(issue);
  if (!key) return { error: `start refused: issue "${issue}" is not a number.` };
  if (!STEP_IDS.includes(to))
    return {
      error: `start refused: "${to}" is not a step. An issue starts at one of: ${STEP_IDS.join(", ")}.`,
    };
  /** @type {FlowState} */
  const state = { issue: key, at: to, triage: 0, fix: 0 };
  if (to !== "screening") state.placed = to;
  // Placed in a counted step: being there is the first visit / the first round.
  if (to === "triage" || to === "fix") state[to] = 1;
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

/** `#84 · Design[ · blocked: <text>] · triage 1/2 · fix 0/3[ · placed at Review]`. @param {FlowState} state */
export function title(state) {
  const blocked = blockedPart(state);
  const parts = [
    `#${state.issue}`,
    where(state),
    ...(blocked ? [blocked] : []),
    `triage ${state.triage}/${TRIAGE_LIMIT}`,
    `fix ${state.fix}/${limitOf(state, "fix")}`,
  ];
  if (state.placed) parts.push(`placed at ${nameOf(state.placed)}`);
  return parts.join(" · ");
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
