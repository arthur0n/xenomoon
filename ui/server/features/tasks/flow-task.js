// The flow task of one issue, as pure list code: it takes a task list and returns the new
// one, and never touches disk. tasks-store.js persists what it returns. It must not import
// ui/server/core/config.js (directly or through another import): a hook process with no
// server config loads it.
import {
  DISPLAY_NAMES,
  DONE,
  OWNER_STOPS,
  STEP_IDS,
  TRIAGE_LIMIT,
  WAITING_ISSUE,
  allowedMoves,
  countsText,
  fromLegacyTitle,
  move,
  skippedWords,
  start,
  title as flowTitle,
  where as placeOf,
} from "./flow-machine.js";
import { designReady, slicesFinished } from "./design-record.js";
import { applyDrop, dropsOf } from "./flow-machine.drops.js";
import { clampOptions, isSetupPreset, presetFields } from "../../../lib/question-preset.js";
import { issueTitle } from "../../../lib/issue-title.js";
import { MAX_WHY } from "../../../lib/card-context.js";
import { flowHoldRefusal } from "./flow-task.holds.js";
import { landRefusal } from "./flow-task.library.js";
import { publishNote } from "./flow-task.publish.js";
import { moveNote, withLanding } from "./flow-task.landing.js";
import {
  listsMove,
  outsideDefaults,
  outsideGate,
  outsideList,
  outsideStop,
  stampLandAfter,
  waitsForCommit,
} from "./flow-task.outside.js";
import { FLOW_TITLE, findOpenFlow, flowIssueOf, heldByOther, isOpenFlow } from "../../../lib/flow-key.js"; // prettier-ignore
import { issueArg, issueLabel, parseIssueRef, resolveIssue } from "../../../lib/issue-ref.js";
import { withFailNotice } from "./proof-run.carry.js";
import { PROOF_STATES, PROOF_TRIES, triesOf } from "./proof-run.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** The project's rules the caller reads and passes in as plain values (this module reads no
 * settings): `noAgentPush`, the project forbids every agent push (`github.noAgentPush`);
 * `stop`, the issue's How far stop id (ui/lib/stop-points.js), null or absent when unknown;
 * `syncHold`, the path of the install's sync hold file when it is present (flow-task.holds.js);
 * `paused`, the `since` of the owner's pause when it is there (pause.js); `buildOutside`, the
 * project's building is done outside the hub (`"build": "outside"`, flow-task.outside.js, #191).
 * @typedef {{ noAgentPush?: boolean, stop?: string | null, syncHold?: string | null, paused?: string | null, buildOutside?: boolean }} ProjectRules */
/** Where an issue named to a gate is read (#265): `repos`, the project's repo names with their own
 * issue lists (resolveIssue).
 * @typedef {{ repos?: string[] }} IssueScope */

/** The board key of an issue that was already resolved (`12` or `x#12`, #265), kept as given:
 * never a second resolve. undefined when it holds no number.
 * @param {string | number | null | undefined} issue @returns {string | undefined} */
export const issueKeyOf = (issue) => parseIssueRef(issue)?.key;

export const OWNERS = new Set(["agent", "user"]);
export const STATUSES = new Set(["pending", "in_progress", "done"]);

/** Next `t<n>` id, one past the highest numeric suffix in use.
 * @param {Task[]} list @returns {string} */
function nextId(list) {
  const max = list.reduce((m, t) => {
    const n = Number(String(t.id).replace(/^t/, ""));
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  return `t${max + 1}`;
}

/** The issue a plain task (no kind: an agent task or an ASYNC TODO) keeps when its spec names a
 * valid one (#211, #305); undefined for every other task, which keeps no issue from makeTask.
 * @param {{ kind?: Task["kind"], issue?: unknown }} spec @returns {number | string | undefined} */
const taskIssue = (spec) => (!spec.kind ? presetFields({ issue: spec.issue }).issue : undefined);

/** A task; one that names its issue keeps `issue` (#305: the board draws an agent task under that
 * issue's row); only an ASYNC TODO (owner "user") is titled "#N: <title>" (#211).
 * @param {Task[]} list @param {{ title?: string, owner?: string, note?: string, status?: string, agent?: string, agentId?: string, kind?: Task["kind"], options?: unknown[], answer?: string, issue?: string | number }} spec @param {string} now @returns {Task} */
export function makeTask(list, spec, now) {
  const issue = taskIssue(spec);
  const title = String(spec.title ?? "untitled");
  return {
    id: nextId(list),
    title: (spec.owner === "user" ? issueTitle(issue, title) : title).slice(0, 200),
    owner: OWNERS.has(spec.owner ?? "") ? /** @type {Task["owner"]} */ (spec.owner) : "agent",
    status: STATUSES.has(spec.status ?? "")
      ? /** @type {Task["status"]} */ (spec.status)
      : "pending",
    note: spec.note ? String(spec.note).slice(0, 500) : undefined,
    // Which agent created this task, so the server can deterministically close a
    // sub-agent's open tasks when it finishes (see closeOpenByAgent). "main" =
    // orchestrator; "background" = a bridged background worker; otherwise the
    // sub-agent's subagent_type. Internal — the client renderer ignores it.
    agent: spec.agent ? String(spec.agent).slice(0, 80) : undefined,
    // A helper's own id (#262), from the sub-agent grant hook: two "background" helpers differ by it.
    ...(spec.agentId ? { agentId: String(spec.agentId).slice(0, 80) } : {}),
    // Async-question fields (mcp__ui__ask). Absent on ordinary tasks.
    ...(spec.kind === "question" || spec.kind === "objective" ? { kind: spec.kind } : {}),
    ...(clampOptions(spec.options) ? { options: clampOptions(spec.options) } : {}),
    ...(spec.answer != null ? { answer: String(spec.answer).slice(0, 1000) } : {}),
    ...(issue ? { issue } : {}),
    created: now,
  };
}

/** Whether `t` is an agent task of the caller: its label is `agent` and, when `agentId` is given (a
 * helper's op complete_open, #262), its id is `agentId` too; a task with no id then is not.
 * @param {Task} t @param {string | undefined} agent @param {string} [agentId] @returns {boolean} */
export const isCallersTask = (t, agent, agentId) =>
  t.owner === "agent" &&
  (agent == null || t.agent === agent) &&
  (agentId == null || t.agentId === agentId);

// The open-flow predicate and the issue lookup live in ui/lib/flow-key.js (#179).
export { FLOW_TITLE, findOpenFlow, flowIssueOf, heldByOther, isOpenFlow };

/** The refusal of `what` (`op "flow"`, `op "next"`, `publish`) on an issue another live session
 * holds (heldByOther, #271), naming that session. @param {string} what @param {string} issue
 * @param {string} holder its key @param {string} [line] what it said last, for the owner */
export const heldRefusal = (what, issue, holder, line) =>
  `${what} refused: ${issueLabel(issue)} is held by session ${holder}${line ? ` ("${line.slice(0, 80)}")` : ""}, which works on it now. Go on with another issue; to hand ${issueLabel(issue)} over, the owner stops or closes that session.`;
export const FLOW_CALL = '{op:"flow", issue:84, to:"design"}';
/** The mark a flow task started from now on carries (`flow.v`); an older one has none. */
export const FLOW_VERSION = 2;

/** An open goal: an objective not done. @param {Task} t */
export const isOpenGoal = (t) => t.kind === "objective" && t.status !== "done";

/** The open goal of session `session` (#271): its own (the goal's `session`), else the shared one, a
 * goal with no session or whose session is gone (`isLive`; default: every session is there). No
 * session given: the shared one. Each live session keeps its own goal beside the others.
 * @param {Task[]} list @param {string} [session] @param {(key: string) => boolean} [isLive]
 * @returns {Task | undefined} */
export function openObjective(list, session, isLive = () => true) {
  const open = list.filter(isOpenGoal);
  const own = session ? open.find((t) => t.session === session) : undefined;
  return own ?? open.find((t) => !t.session || !isLive(t.session));
}

/** The one writer of an objective tag mark: `issue`'s entry in each open objective's tag gets
 * `mark` (its flow reached Done, or its open flow task was removed); every session's goal that
 * lists it (#271). No open objective, no tag, or an issue not in a tag → the same `list`. `mark`
 * null clears it (Done → Proof failed, #232).
 * @param {Task[]} list @param {string} issue canonical @param {"done" | "dropped" | null} mark
 * @returns {Task[]} */
export function markObjective(list, issue, mark) {
  // An entry is a number (bare) or a repo key as text (#265); both compare by their board key.
  const n = issueKeyOf(issue);
  const mine = (/** @type {{ issue: number | string }} */ i) => n != null && issueKeyOf(i.issue) === n; // prettier-ignore
  const unmark = (/** @type {{ issue: number | string }} */ i) => ({ issue: i.issue });
  if (!list.some((t) => isOpenGoal(t) && t.tag?.issues.some(mine))) return list;
  return list.map((t) => {
    const tag = t.tag;
    if (!isOpenGoal(t) || !tag?.issues.some(mine)) return t;
    const issues = tag.issues.map((i) => (!mine(i) ? i : mark ? { ...i, mark } : unmark(i)));
    return { ...t, tag: { ...tag, issues } };
  });
}

/** How a refused reply begins: the error comes first, and every refusal of the tasks tool, the
 * flow machine and the question gate opens with one of these markers. A reply is a refusal by
 * this marker, never by the word "refused" alone (user text such as a slice title may hold it). */
export const REFUSAL =
  /^(?:op "[^"]+" refused:|move(?: to "[^"]+")? refused:|start refused:|question refused:)/;

/** flowLine of the issue's open flow task when its state can be read, else undefined.
 * @param {Task[]} list @param {string | number | undefined} issue @param {ProjectRules} [rules]
 * @returns {string | undefined} */
export function openFlowLine(list, issue, rules = {}) {
  const key = issueKeyOf(issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  const state = open && (open.flow ?? fromLegacyTitle(open.title));
  return state ? flowLine(state, false, false, rules) : undefined;
}

/** The reason of a move flowNext would refuse or force, without the refusal prefix: the
 * status line of a move that worked never opens with a REFUSAL marker.
 * @param {string} s @returns {string} */
const reason = (s) =>
  s
    .replace(/\s+/g, " ")
    .replace(/^op "flow" refused: the move .*? is refused for #\S+: /, "")
    .replace(/^move refused: /, "")
    .trim();

/** One move of flowNext as text: where it lands and whether that is a stop, the forced waiting
 * state of a budget, or why it is blocked. Kept on one line (the flow-reject hook prints it).
 * @param {FlowNextMove} m @returns {string} */
function moveText(m) {
  if (m.refused != null) return `${m.to} blocked (${reason(m.refused)})`;
  const lands = m.lands ?? m.to;
  const stop = m.stop ? "stop" : "no stop";
  if (m.forced != null)
    return `${m.to} forced to ${DISPLAY_NAMES[lands] ?? lands}, ${stop} (${reason(m.forced)})`;
  const drops = m.drops ? `, drops: ${m.drops}` : "";
  return `${m.to} → ${DISPLAY_NAMES[lands] ?? lands}, ${stop}${drops}`;
}

/** What an issue at Commit or Ready, not published waits for when no agent may push. */
const OWNER_PUSH =
  " Publishing is the owner's in this project (github.noAgentPush): no agent pushes; the issue waits in Ready, not published for the owner's push.";
/** Where OWNER_PUSH is said: the step that would enter Publish, and the state it lands in instead. */
const OWNER_PUSH_AT = new Set(["commit", "ready-not-published"]);
/** What the issue's stop holds, said where it holds: the step before the hold and the hold itself. */
const STOP_NOTES = Object.freeze(
  /** @type {Record<string, { at: ReadonlySet<string>, note: string }>} */ ({
    "no-commit": {
      at: new Set(["review", "fix", "ready-not-committed"]),
      note: " The issue's stop is no commit: it waits in Ready, not committed, the change left uncommitted, for the owner's word.",
    },
    commit: {
      at: new Set(["commit", "ready-not-published"]),
      note: " The issue's stop is commit: it waits in Ready, not published for the owner's word.",
    },
  }),
);

/** Which hold the status line names at `at`: noAgentPush first, else the issue's stop.
 * @param {string} at @param {ProjectRules} rules @returns {string} */
function holdNote(at, rules) {
  if (rules.noAgentPush && OWNER_PUSH_AT.has(at)) return OWNER_PUSH;
  const stop = rules.stop ? STOP_NOTES[rules.stop] : undefined;
  return stop?.at.has(at) ? stop.note : "";
}

/** The status line of op "flow" and op "next", built from flowNext: where the issue is now,
 * whether the orchestrator may stop there, each forward move and the way out with what really
 * happens if taken, and the step doc. One line.
 * @param {FlowState} s @param {boolean} placed @param {boolean} done @param {ProjectRules} [rules]
 * @returns {string} */
export function flowLine(s, placed, done, rules = {}) {
  const next = flowNext(s, s.issue, rules);
  const label = issueLabel(s.issue);
  if (done || next.done) return `${label} is Done; its flow task is closed.`;
  const where = placed ? `placed at ${DISPLAY_NAMES[s.at] ?? s.at}` : `is at ${placeOf(s)}`;
  const list = (/** @type {FlowNextMove[]} */ ms) => ms.map(moveText).join("; ") || "none";
  const doc = next.doc ? ` Doc: ${next.doc}.` : "";
  const owner = holdNote(s.at, rules);
  // The steps an outside landing skipped (#340): they did not happen.
  const skipped = skippedWords(s);
  return (
    `${label} ${where} (triage ${s.triage}/${TRIAGE_LIMIT}, ${countsText(s)}${skipped ? `, ${skipped}` : ""}). ` +
    `May stop: ${next.mayStop ? "yes" : "no"}. Next: ${list(next.forward)}. ` +
    `Way out: ${list(next.wayOut)}.${owner}${publishNote(s)}${doc}`
  );
}

/** The canonical issues with an open flow task (isOpenFlow, flowIssueOf), each once, in list order.
 * @param {Task[]} list @returns {string[]} */
export const openFlowIssues = (list) => [
  ...new Set(
    list
      .filter(isOpenFlow)
      .map(flowIssueOf)
      .filter((k) => k !== undefined),
  ),
];

/** The one issue a question is about (#165 F11): the named one (canonical; undefined when it is no
 * number), else, unless it is a setup preset, the sole open flow issue; else undefined. Both
 * question gates (questionGate, the review-comments gate) judge this issue.
 * `repos`: the project's repo names with own lists, as
 * resolveIssue takes them (#265).
 * @param {Task[]} list @param {string | number | null | undefined} issue
 * @param {{ preset?: string } & IssueScope} [opts] @returns {string | undefined} */
export function questionIssue(list, issue, opts = {}) {
  if (issue != null && String(issue).trim() !== "") {
    const r = resolveIssue(issue, { board: list, repos: opts.repos });
    return r.ok ? r.key : undefined;
  }
  if (isSetupPreset(opts.preset)) return undefined;
  const open = openFlowIssues(list);
  return open.length === 1 ? open[0] : undefined;
}

/** questionGate for a question that names no issue (#112 decision 1): a setup preset passes; with
 * exactly one open flow issue it is judged as that issue; with two or more the main session's
 * question passes (a debrief, a new request: #216) and a sub-agent's must name its issue; with none
 * it passes.
 * @param {Task[]} list @param {{ preset?: string, main?: boolean } & IssueScope} opts
 * @returns {{ ok: true } | { ok: false, message: string, at?: string }} */
function noIssueGate(list, { preset, main, repos }) {
  if (isSetupPreset(preset)) return { ok: true };
  const open = openFlowIssues(list);
  if (open.length > 1 && main) return { ok: true };
  if (open.length > 1)
    return {
      ok: false,
      message:
        `question refused: the question names no issue and ${open.length} issues are open in the ` +
        `flow (${open.map(issueLabel).join(", ")}). Ask again with the issue it is about ` +
        `(issue: <N>).`,
    };
  const only = questionIssue(list, undefined, { preset });
  if (!only) return { ok: true };
  const r = questionGate(list, only, { repos });
  if (r.ok) return r;
  const note = `the question names no issue and ${issueLabel(only)} is the one issue open in the flow, so it counts as ${issueLabel(only)}. `;
  return { ...r, message: r.message.replace(/^question refused: /, `question refused: ${note}`) };
}

/** Where a question passes: the OWNER_STOPS and Proof, for the go-live question of
 * plugin/docs/flow/proof.md (#273). Waiting for the proof and Proof failed stay refused. */
const QUESTION_PASSES = new Set([...OWNER_STOPS, "proof"]);

/**
 * May a question go to the owner about `issue` now? Only at an OWNER_STOPS state or at Proof. No open flow
 * task, or a flow task that cannot be read → it passes. No issue → noIssueGate.
 * @param {Task[]} list @param {string | number | null | undefined} issue
 * @param {{ preset?: string, buildOutside?: boolean, main?: boolean } & IssueScope} [opts] `preset`, the preset
 *   of a preset ask (a setup preset passes); `buildOutside`, the project is built outside the hub:
 *   at Build the refusal says the issue waits for its commit on main (#191); `main`, the main
 *   session asks (a no-issue question passes with two or more issues open, #216)
 * @returns {{ ok: true } | { ok: false, message: string, at?: string }} */
export function questionGate(list, issue, opts = {}) {
  if (issue == null || String(issue).trim() === "") return noIssueGate(list, opts);
  const r = resolveIssue(issue, { board: list, repos: opts.repos });
  if (!r.ok)
    return {
      ok: false,
      message:
        r.reason === "not-an-issue"
          ? `question refused: issue "${issue}" is not a number. Send the issue as a number, e.g. 84.`
          : `question refused: ${r.error}`,
    };
  const key = r.key;
  const state = stateOf(r.task);
  const at = state?.at;
  // At Proof the go-live question reaches the owner directly, no holder card first (#273, proof.md).
  if (!state || !at || QUESTION_PASSES.has(at)) return { ok: true };
  const allowed = allowedMoves(state);
  // Done is no active flow; and a refusal never goes out with an empty way out.
  if (at === DONE || !allowed.length) return { ok: true };
  if (opts.buildOutside && at === "build")
    return { ok: false, at, message: `question refused: ${waitsForCommit(key)}` };
  const stops = [...OWNER_STOPS.map((id) => DISPLAY_NAMES[id] ?? id), "Proof (the go-live question)"].join("; "); // prettier-ignore
  return {
    ok: false,
    at,
    message:
      `question refused: ${issueLabel(key)} is at ${DISPLAY_NAMES[at] ?? at}, which is not an owner stop. ` +
      `The owner stops are: ${stops}. Work inside the confirmed Design is done without asking. ` +
      `Work that cannot go on: ${askWayOut(allowed, key)}` +
      `Write in your report what you did instead of asking.`,
  };
}

/** The way out of a refused question: it names only moves the machine accepts from the current state.
 * @param {string[]} allowed @param {string} key @returns {string} */
function askWayOut(allowed, key) {
  return allowed.includes("waiting-owner")
    ? `move the issue to waiting-owner with the tasks tool ` +
        `({op:"flow", issue:${issueArg(key)}, to:"waiting-owner", why:"<why the owner is asked now>"}), name the one missing thing, then ask. `
    : `the flow does not allow waiting-owner from here; it allows only: ${allowed.join(", ")}. ` +
        `Move to that step first with the tasks tool ` +
        `(${allowed.map((to) => `{op:"flow", issue:${issueArg(key)}, to:"${to}"}`).join(" or ")}); ` +
        `from there waiting-owner is reachable. Then move to waiting-owner, name the one missing thing, then ask. `;
}

/** May issue `issue` leave Publish for Waiting for the proof? Answers like designReady. The
 * tasks store builds it from publish-check.js (gh and git reads); this file never reads them.
 * `landing` on a pass: what it saw land (#155), kept on the state by withLanding; `dropped`: the
 * leftovers it let pass (#320), kept in the task's note by moveNote.
 * @typedef {(issue: string) => { ready: true, landing?: "merged", dropped?: string } | { ready: false, missing: string }} PublishCheck */

/** The move whose check reads GitHub and git, run for every flow, old ones included (#131). */
const PUBLISH_MOVE = "publish>waiting-proof";

/** What a move takes besides the list: the project's rules, the Publish check, the count of
 * unlanded decisions to keep (flow-task.library.js; Build → Review is refused while it is above 0),
 * the outside landing's check and records reader (flow-task.outside.js, #191), and `session`: the
 * key of the session whose agent makes the move, kept as `flow.session` (#271; absent for the
 * owner's card answer and a move of the server's own, which set nothing).
 * @typedef {ProjectRules & { session?: string, publishCheck?: PublishCheck, unlandedCount?: import("./flow-task.library.js").UnlandedCount, outsideCheck?: import("./flow-task.outside.js").OutsideCheck, missingAtRef?: import("./flow-task.outside.js").MissingAtRef }} FlowOpts */

/** setFlow's answer when its caller gave no PublishCheck: the move fails closed. @type {PublishCheck} */
const NO_PUBLISH_CHECK = () => ({
  ready: false,
  missing: 'no publish check was given to this move; only the tasks op "flow" can make it',
});

/** The move asked of an open flow task, or why there is none (title-only task upgraded first).
 * @param {Task} open @param {string} issue @param {string | undefined} to
 * @param {FlowOpts} [opts] the project's rules and the publish>waiting-proof check (see flowRules)
 * @returns {{ state?: FlowState, error?: string, done?: boolean }} */
export function moveOpen(open, issue, to, opts = {}) {
  const current = open.flow ?? fromLegacyTitle(open.title);
  if (!current)
    return {
      error: `op "flow" refused: the open flow task ${open.id} "${open.title}" cannot be read as a flow state; the owner must remove that task before ${issueLabel(issue)} can move.`,
    };
  if (to == null)
    return {
      error: `op "flow" refused: "to" is required once ${issueLabel(issue)} is in the flow; it is at ${DISPLAY_NAMES[current.at] ?? current.at}. Allowed: ${allowedMoves(current).join(", ") || "none"}.`,
    };
  return flowRules(current, move(current, to), issue, opts);
}

/** The checks a v2 flow must pass to make one move, keyed `from>to`. Each answers like designReady.
 * @type {Readonly<Record<string, (s: FlowState) => { ready: true } | { ready: false, missing: string }>>} */
const MOVE_CHECKS = Object.freeze({
  "design>plan": designReady,
  "build>review": slicesFinished,
});

/** The small route (#324) has no Design, so Build → Review asks no slices.
 * @param {FlowState} current @param {string} key `from>to` */
const noSlices = (current, key) => key === "build>review" && current.route === "small";

/** Why the move `key` of `current` is refused by its check or the library rule (`missing`, null
 * when it is not), what the Publish check saw land (#155) and the leftovers it let pass (#320).
 * @param {FlowState} current @param {string} key `from>to` @param {string} issue @param {FlowOpts} opts
 * @returns {{ missing: string | null, landing?: "merged", dropped?: string, outside?: import("./flow-task.outside.js").OutsideRecord }} */
function moveMissing(current, key, issue, opts) {
  const check =
    key === PUBLISH_MOVE
      ? opts.publishCheck?.(issue)
      : current.v === FLOW_VERSION && !noSlices(current, key)
        ? MOVE_CHECKS[key]?.(current)
        : undefined;
  if (check && !check.ready) return { missing: check.missing };
  const { landing, dropped } = /** @type {{ landing?: "merged", dropped?: string }} */ (
    check ?? {}
  );
  return { missing: landRefusal(key, issue, opts.unlandedCount), landing, dropped };
}

/**
 * The rules a flow adds to a move the machine accepted. Any flow: a move that drops something
 * (flow-machine.drops.js dropsOf: entering Design from a later step) deletes those fields, so a
 * new approval and a new attack can run (#123 Tech design 1, 7). A move that enters Commit or Publish lands as hold says,
 * before any other check. Any flow: Publish → Waiting for the proof is refused until `opts.publishCheck`
 * is ready; with no `publishCheck` (flowNext, pure) that move is not checked here.
 * A v2 flow (`v === FLOW_VERSION`) only: a move in MOVE_CHECKS is refused until its check is
 * ready. Any flow: Build → Review is refused while `opts.unlandedCount` is above 0 (#76).
 * A refusal and a forced waiting state (budget) pass unchanged.
 * @param {FlowState} current @param {{ state?: FlowState, error?: string, done?: boolean }} res @param {string} issue
 * @param {FlowOpts} [opts]
 * @returns {{ state?: FlowState, error?: string, done?: boolean, dropped?: string }} */
export function flowRules(current, res, issue, opts = {}) {
  if (!res.state || res.error) return res;
  const held = hold(current, res, opts);
  if (held !== res) return held;
  const to = res.state.at;
  /** @type {ReturnType<typeof moveMissing> & { skippedSteps?: string[] }} */
  const { missing, landing, outside, dropped, skippedSteps } =
    outsideGate(current, to, issue, opts) ??
    moveMissing(current, `${current.at}>${to}`, issue, opts);
  if (missing)
    return {
      error: `op "flow" refused: the move ${DISPLAY_NAMES[current.at] ?? current.at} → ${DISPLAY_NAMES[to] ?? to} is refused for ${issueLabel(issue)}: ${missing}`,
    };
  const landed = withLanding(dropped ? { ...res, dropped } : res, landing, outside, skippedSteps);
  const drop = dropsOf(current, to);
  if (!drop) return landed;
  return { ...landed, state: applyDrop(/** @type {FlowState} */ (landed.state), drop) };
}

/** The waiting state the issue's stop puts in place of the step entered, `stop>step`. */
const STOP_HOLDS = Object.freeze(
  /** @type {Record<string, string>} */ ({
    "no-commit>commit": "ready-not-committed",
    "commit>publish": "ready-not-published",
  }),
);

/** The waiting state a result entering `to` lands in instead, if any: noAgentPush holds every
 * entry into Publish; the issue's stop holds once, so the owner's word that leaves its waiting
 * state (`from`) goes on. @param {string} to @param {ProjectRules} rules @param {string} [from]
 * @returns {string | undefined} */
function holdOf(to, rules, from) {
  if (to === "publish" && rules.noAgentPush) return "ready-not-published";
  const held = STOP_HOLDS[`${rules.stop}>${to}`];
  return held && held !== from ? held : undefined;
}

/** A result that enters a held step goes to its waiting state instead (holdOf), so nothing is
 * committed or pushed: Publish goes on through the machine's own Publish → Ready, not published
 * move; Commit is replaced by the move from `current` (Review or Fix) to Ready, not committed.
 * No hold, or a hold the machine does not allow from there (a return from Waiting for the owner,
 * a flow placed at Commit), passes the result unchanged.
 * @param {FlowState | undefined} current @param {{ state?: FlowState, error?: string, done?: boolean }} res
 * @param {ProjectRules} rules @returns {{ state?: FlowState, error?: string, done?: boolean }} */
function hold(current, res, rules) {
  const to = res.state?.at;
  const at = !res.error && to ? holdOf(to, rules, current?.at) : undefined;
  const base = to === "publish" ? res.state : current;
  if (!at || !base) return res;
  const held = move(base, at);
  return held.state ? held : res;
}

/** Where the move of `current` to `to` lands under `rules` (hold, the decision the move itself
 * makes), or `to` when the machine refuses it; the wait card's options name it (#153).
 * @param {FlowState} current @param {string} to @param {ProjectRules} rules @returns {string} */
export const landingOf = (current, to, rules) =>
  hold(current, move(current, to), rules).state?.at ?? to;

/** The moves that leave the work for a waiting state instead of going forward. */
const WAY_OUT = new Set(["waiting-owner", "needs-information", WAITING_ISSUE]);

/** Where the orchestrator may stop: an owner stop, or Waiting issue (#153: the other issue's
 * landing moves it on, nobody is asked). Waiting for the proof and Proof failed are none (#241):
 * the proof is started and ended by an agent, a failed one goes on to Fix. @param {string} at */
const isStop = (at) => OWNER_STOPS.includes(at) || at === WAITING_ISSUE;

/** A proof whose run used its PROOF_TRIES starts (#241): nothing starts it again and its notice is
 * raised, so the orchestrator may stop there. @param {FlowState} state */
const proofSpent = (state) =>
  PROOF_STATES.includes(state.at) && triesOf(state.proofRun) >= PROOF_TRIES;

/** The one stop rule (#231): may the orchestrator stop at `step` under `buildOutside`? op next's
 * "May stop" line and the end-of-turn reminder (core/turn-end.js) both read it.
 * @param {string} step @param {boolean | undefined} buildOutside @returns {boolean} */
export const mayStopAt = (step, buildOutside) => isStop(step) || outsideStop(step, buildOutside);

/** The step whose doc a waiting state reads, whatever its `from`: the proof and publish waits.
 * waiting-owner and needs-information read the doc of their `from`, itself resolved through
 * this map (waiting-owner from proof-failed reads proof.md).
 * @type {Readonly<Record<string, string>>} */
const WAIT_DOC = Object.freeze({
  "waiting-proof": "proof",
  "proof-failed": "proof",
  "ready-not-committed": "commit",
  "ready-not-published": "publish",
});

/** `drops`: what the move cancels (flow-machine.drops.js), when it drops something.
 * @typedef {{ to: string, name: string, lands?: string, stop?: boolean, forced?: string, refused?: string, drops?: string }} FlowNextMove */

/**
 * What the orchestrator reads about `state` before its next move, without making one: may
 * it stop here, the real outcome of every allowed move (the machine's `move` plus
 * `flowRules`: where it lands, a budget's forced waiting state as `forced`, or the refusal
 * as `refused`), split into forward moves and the way out, and the doc of the step. Pure:
 * reads no disk and does not change `state`.
 * @param {FlowState} state @param {string} [issue] defaults to `state.issue` @param {ProjectRules} [rules]
 * @returns {{ at: string, done: boolean, mayStop: boolean, doc: string | null, forward: FlowNextMove[], wayOut: FlowNextMove[] }} */
export function flowNext(state, issue = state.issue, rules = {}) {
  const done = state.at === DONE;
  /** @type {FlowNextMove[]} */
  const moves = done
    ? []
    : allowedMoves(state)
        .filter((to) => listsMove(state.at, to, rules.buildOutside))
        .map((to) => {
          const res = flowRules(state, move(state, to), issue, rules);
          const name = DISPLAY_NAMES[to] ?? to;
          if (!res.state) return { to, name, refused: res.error };
          const lands = res.state.at;
          const drop = dropsOf(state, to);
          return {
            to,
            name,
            lands,
            stop: isStop(lands),
            ...(res.error ? { forced: res.error } : {}),
            ...(drop ? { drops: drop.text } : {}),
          };
        });
  // A wait entered from a waiting state (waiting-owner from proof-failed) reads that state's doc.
  const from = state.from && (WAIT_DOC[state.from] ?? state.from);
  const step = STEP_IDS.includes(state.at) ? state.at : (WAIT_DOC[state.at] ?? from);
  return {
    at: state.at,
    done,
    mayStop: !done && (mayStopAt(state.at, rules.buildOutside) || proofSpent(state)),
    doc: step && STEP_IDS.includes(step) ? `plugin/docs/flow/${step}.md` : null,
    forward: moves.filter((m) => !WAY_OUT.has(m.to)),
    wayOut: moves.filter((m) => WAY_OUT.has(m.to)),
  };
}

/** `{op:"flow", issue:N, to:"waiting-issue", waitsFor:<issue>}` for issue `issue`. @param {string} issue */
const waitCall = (issue) =>
  `{op:"flow", issue:${issueArg(issue)}, to:"${WAITING_ISSUE}", waitsFor:<issue>}`;

/** The readable flow state of task `t`, if any. @param {Task | undefined} t */
export const stateOf = (t) => (t ? (t.flow ?? fromLegacyTitle(t.title) ?? undefined) : undefined);

/** Why the wait of an issue on issue `on` is refused, judged on the other issue's board state.
 * @param {Task[]} list @param {string} issue @param {string} on @returns {string | undefined} */
function waitTargetRefusal(list, issue, on) {
  const [me, it] = [issueLabel(issue), issueLabel(on)];
  const head = `op "flow" refused: ${me} cannot wait for ${it}:`;
  const goOn = `Go on with ${me} at its step.`;
  const state = stateOf(findOpenFlow(list, on));
  if (!state) {
    const done = list.some((t) => t.kind === "flow" && flowIssueOf(t) === on && stateOf(t)?.at === DONE); // prettier-ignore
    if (done) return `${head} ${it} is Done, so there is nothing to wait for. ${goOn}`;
    return `${head} ${it} is not an open flow issue on this board, so nothing would end the wait. Start the flow of ${it} first ({op:"flow", issue:${issueArg(on)}}), or go on with ${me}.`;
  }
  if (state.at === "waiting-proof" || (state.at === "proof" && outsideList(state).length))
    return `${head} ${it} is at ${placeOf(state)}, its change is already out, so there is nothing to wait for. ${goOn}`;
  if (state.at === WAITING_ISSUE)
    return `${head} ${it} itself waits for ${state.waitsFor ? issueLabel(state.waitsFor) : "an issue"}, and a wait on a waiting issue is not allowed (no chain, no circle). Go on with ${me} until ${it} goes on, then send the wait again.`;
  return undefined;
}

/** The issue a `waitsFor` names, read against the board by resolveIssue (#265); `error` when it is
 * refused (two open flows share its number), `key` undefined when there is no `waitsFor` or no
 * number in it. A repo key (`x#1`) was checked against the project's repos by the caller
 * (resolvedFlowOp) and is kept as given, like the op's own issue (issueKeyOf).
 * @param {Task[]} list @param {string | number | undefined} waitsFor
 * @returns {{ key?: string, error?: string }} */
function waitsForKey(list, waitsFor) {
  if (waitsFor == null || waitsFor === "") return {};
  const ref = parseIssueRef(waitsFor);
  if (ref?.repo) return { key: ref.key };
  const r = resolveIssue(waitsFor, { board: list });
  if (r.ok) return { key: r.key };
  return r.reason === "not-an-issue" ? {} : { error: `op "flow" refused: "waitsFor" ${r.error}` };
}

/** Why op "flow"'s `waitsFor` is refused (#153), or undefined: it goes only with
 * to:"waiting-issue", where it is required, names another issue, and that issue is an open flow
 * issue that is not at Waiting for the proof and does not wait itself.
 * @param {Task[]} list @param {string} issue @param {{ to?: string, waitsFor?: string | number }} op
 * @returns {string | undefined} */
export function waitIssueRefusal(list, issue, op) {
  if (op.to !== WAITING_ISSUE)
    return op.waitsFor == null
      ? undefined
      : `op "flow" refused: "waitsFor" goes only with to:"${WAITING_ISSUE}". Send the move without it, or ${waitCall(issue)}.`;
  const { key: on, error } = waitsForKey(list, op.waitsFor);
  if (error) return error;
  if (!on)
    return `op "flow" refused: to:"${WAITING_ISSUE}" needs "waitsFor", the number of the issue ${issueLabel(issue)} waits for. Send ${waitCall(issue)}.`;
  if (on === issue)
    return `op "flow" refused: ${issueLabel(issue)} cannot wait for itself. Name in "waitsFor" the other issue it waits for.`;
  return waitTargetRefusal(list, issue, on);
}

/**
 * The release of #153: when `landed` is at Waiting for the proof or Done, or at Proof by an outside
 * landing (`outside`, #191), every open flow task
 * waiting for its issue (`waitsFor`) goes back to its `from` by the machine's own return move, so
 * its counters, Design and attack stay as they are. A wait with no readable `from` stays.
 * @param {Task[]} list @param {FlowState} landed
 * @returns {{ list: Task[], lines: string[] }} `lines`: "#B goes on at <step>." per released issue */
export function releaseWaiting(list, landed) {
  const outside = landed.at === "proof" && outsideList(landed).length > 0;
  if (landed.at !== "waiting-proof" && landed.at !== DONE && !outside) return { list, lines: [] };
  return releaseWaitersOf(list, landed.issue);
}

/** Every open flow task waiting for issue `on` goes back to its `from` (releaseWaiting's move);
 * also called when the flow task of `on` is removed from the board, so no wait outlives it.
 * @param {Task[]} list @param {string} on @returns {{ list: Task[], lines: string[] }} */
export function releaseWaitersOf(list, on) {
  /** @type {string[]} */
  const lines = [];
  const next = list.map((t) => {
    const f = isOpenFlow(t) ? t.flow : undefined;
    if (f?.at !== WAITING_ISSUE || f.waitsFor !== on || !f.from) return t;
    const back = move(f, f.from).state;
    if (!back) return t;
    lines.push(`${issueLabel(f.issue)} goes on at ${DISPLAY_NAMES[back.at] ?? back.at}.`);
    return { ...t, flow: back, title: flowTitle(back) };
  });
  return lines.length ? { list: next, lines } : { list, lines };
}

/** The steps a new flow may not be placed at: they need an approved, attacked Design first. */
const NO_START = new Set(["plan", "build"]);

/**
 * Starts the flow of `issue` at `to` (the machine's `start`), refused at a step in NO_START:
 * a new flow has no approved Design, so it starts at Design or earlier. A machine refusal
 * passes unchanged; a flow placed at Publish lands as hold says.
 * @param {string} issue @param {string | undefined} to @param {ProjectRules} [rules]
 * @returns {{ state?: FlowState, error?: string, done?: boolean }} */
export function startRules(issue, to, rules = {}) {
  if (to == null || !NO_START.has(to)) return hold(undefined, start(issue, to), rules);
  return {
    error: `op "flow" refused: a new flow cannot start at ${DISPLAY_NAMES[to] ?? to} because ${issueLabel(issue)} has no approved Design. Start at Design with {op:"flow", issue:${issueArg(issue)}, to:"design"}, get the Design approved and attacked, then move on.`,
  };
}

/** Why op "flow" may not start or move the issue at all: a hold (flowHoldRefusal) or a bad wait
 * on another issue (waitIssueRefusal). @param {Task[]} list @param {string} issue
 * @param {Task | undefined} open @param {{ to?: string, waitsFor?: string | number }} op
 * @param {ProjectRules} rules @returns {string | undefined} */
const moveRefusal = (list, issue, open, op, rules) =>
  flowHoldRefusal(issue, !!open, op.to, rules) ?? waitIssueRefusal(list, issue, op);

/** Why a move that drops something (flow-machine.drops.js) is refused without `confirmed: true`
 * (#153), or undefined: the owner hears what it cancels first. A move that drops nothing never
 * needs `confirmed`. @param {Task} open @param {string} issue @param {string | undefined} to
 * @param {boolean | undefined} confirmed @returns {string | undefined} */
function unconfirmedDrop(open, issue, to, confirmed) {
  const current = stateOf(open);
  const drop = current && confirmed !== true ? dropsOf(current, to) : undefined;
  if (!drop || !current || !to) return undefined;
  return `op "flow" refused: the move ${placeOf(current)} → ${DISPLAY_NAMES[to] ?? to} for ${issueLabel(issue)} cancels ${drop.text}. Tell the owner what this cancels, then call again with \`confirmed: true\`.`;
}

/** moveOpen, then the owner's confirmation of a move that drops something (unconfirmedDrop).
 * @param {Task} open @param {string} issue @param {{ to?: string, confirmed?: boolean }} op
 * @param {FlowOpts} opts @returns {{ state?: FlowState, error?: string, done?: boolean }} */
function confirmedMove(open, issue, op, opts) {
  const res = moveOpen(open, issue, op.to, opts);
  const unconfirmed = res.state && !res.error && unconfirmedDrop(open, issue, op.to, op.confirmed);
  return unconfirmed ? { error: unconfirmed } : res;
}

/** The state a move of `open` writes: with `waitsFor` (withWaitsFor, read on `list`) and `landAfter`
 * stamped when the move starts a new implementation attempt (#191, stampLandAfter).
 * @param {Task[]} list @param {Task} open @param {FlowState} state
 * @param {string | number | undefined} waitsFor @param {string} now @returns {FlowState} */
function movedState(list, open, state, waitsFor, now) {
  const next = withWaitsFor(list, state, waitsFor);
  const before = stateOf(open);
  // A failed proof raises its laptop notice in the same write (#241).
  return before ? withFailNotice(before, stampLandAfter(before, next, now), now) : next;
}

/** The state of a move into Waiting issue carries the issue it waits for, read on the board `list`
 * as waitIssueRefusal read and checked it (waitsForKey).
 * @param {Task[]} list @param {FlowState} state @param {string | number | undefined} waitsFor
 * @returns {FlowState} */
function withWaitsFor(list, state, waitsFor) {
  const on = waitsForKey(list, waitsFor).key;
  return state.at === WAITING_ISSUE && on ? { ...state, waitsFor: on } : state;
}

/** `state` with the agent's why of a wait for the owner (#230) as `waitWhy`, kept so a lost card
 * is rebuilt with it; `state` unchanged when the move did not ask for Waiting for the owner (a
 * stop the budget forced keeps the server's why), or with no why.
 * @param {FlowState} state @param {string | undefined} to the move asked for
 * @param {string | undefined} why @returns {FlowState} */
function withWaitWhy(state, to, why) {
  const asked = to === "waiting-owner" && state.at === "waiting-owner";
  const said = asked ? (why?.trim() ?? "") : "";
  return said ? { ...state, waitWhy: said.slice(0, MAX_WHY) } : state;
}

/** A new flow on a route: `_route` and `_request` are set only by the tasks tool once the owner's
 * typed words passed its check (ui/server/core/owner-requests.js). It keeps the route and the
 * request. The bug route (#319) starts at Triage, not placed there; the small route (#324) starts
 * where the op says. Any other start is unchanged.
 * @param {FlowState} state @param {{ _route?: string, _request?: string }} op @returns {FlowState} */
function routed(state, op) {
  if ((op._route !== "bug" && op._route !== "small") || !op._request) return state;
  /** @type {FlowState} */
  const next = { ...state, route: op._route, request: op._request };
  if (op._route === "bug") delete next.placed;
  return next;
}

/** Where a new flow starts: Triage on the bug route (#319, routed), else the op's `to` (the small
 * route too, #324).
 * @param {{ to?: string, _route?: string }} op @returns {string | undefined} */
const startTo = (op) => (op._route === "bug" ? "triage" : op.to);

/** `state` held by the agent's session that moves it (#271, `flow.session`); unchanged with no
 * session (the owner's card answer, a move of the server's own).
 * @param {FlowState} state @param {string | undefined} session @returns {FlowState} */
export const withHolder = (state, session) => (session ? { ...state, session } : state);

/** The note the move `res` of `open` writes (moveNote), or no field. @param {Task | undefined} open
 * @param {string | undefined} said @param {ReturnType<typeof flowRules>} res @returns {{ note?: string }} */
function noteField(open, said, res) {
  const note = moveNote(stateOf(open)?.at, open?.note, said ?? undefined, res.dropped);
  return note === undefined ? {} : { note };
}

/**
 * The FLOW task of one issue, driven by the flow machine (flow-machine.js): the caller
 * names the issue and the move (`to`); the machine decides, and the task stores the
 * FlowState with `title(state)` as its title. One open per canonical issue (found by
 * `flow.issue`, or by the `#N ·` prefix of a title-only task, which is upgraded on this
 * first touch). Only `to:"done"` closes it: from proof, or
 * before Contract while the GitHub issue is closed (#215). owner:"agent" so a closed one is
 * pruned like any done agent task; while open, every other closer and generic
 * update/remove skips or refuses it (isOpenFlow guards). A refusal returns the same
 * `list` (not written), except a budget refusal, whose forced waiting state is saved.
 * Publish → Waiting for the proof asks `opts.publishCheck`; without one that move is refused.
 * A move that drops something is refused until `confirmed: true` (unconfirmedDrop).
 * A move into Waiting for the owner keeps the agent's `why` as `flow.waitWhy` (#230).
 * A start with `_route: "bug"` (the tasks tool's checked route, #319) starts at Triage (routed).
 * @param {Task[]} list @param {{ title?: string, note?: string, status?: string, _by?: string, issue?: string | number, to?: string, waitsFor?: string | number, confirmed?: boolean, why?: string, _route?: string, _request?: string }} op @param {string} now
 * @param {FlowOpts} [opts] the project's rules, read by the caller, and the publish check (flowRules)
 * @returns {{ list: Task[], error?: string, info?: string }} */
export function setFlow(list, op, now, opts = {}) {
  const { noAgentPush, stop, syncHold, paused, buildOutside } = opts;
  const rules = { noAgentPush, stop, syncHold, paused, buildOutside };
  // A refusal keeps the list and, when the issue's open flow state is readable, its status line.
  const line = openFlowLine(list, op.issue, rules);
  /** @param {string | undefined} error */
  const refuse = (error) => ({ list, error, ...(line ? { info: line } : {}) });
  if (op.title != null || op.status != null)
    return refuse(
      `op "flow" refused: it takes no "title" or "status" — the tool keeps the step and counters. Send ${FLOW_CALL}.`,
    );
  // A key resolved by the caller (resolvedFlowOp, #265), kept as given.
  const issue = issueKeyOf(op.issue);
  if (!issue)
    return {
      list,
      error: `op "flow" refused: issue "${op.issue}" is not a number. Send ${FLOW_CALL}.`,
    };
  const open = findOpenFlow(list, issue);
  const held = moveRefusal(list, issue, open, op, rules);
  if (held) return refuse(held);
  const res = open
    ? confirmedMove(open, issue, op, {
        ...rules,
        publishCheck: opts.publishCheck ?? NO_PUBLISH_CHECK,
        unlandedCount: opts.unlandedCount,
        ...outsideDefaults(opts),
      })
    : startRules(issue, startTo(op), rules);
  if (!res.state) return refuse(res.error);
  // Only a flow started here is marked; a move keeps the state's fields (v, design, attack) as they are.
  const moved = open
    ? movedState(list, open, res.state, op.waitsFor, now)
    : routed({ ...res.state, v: FLOW_VERSION }, op);
  const state = withHolder(withWaitWhy(moved, op.to, op.why), opts.session);
  const fields = {
    flow: state,
    title: flowTitle(state),
    ...noteField(open, op.note, res),
    ...(res.done ? { status: /** @type {Task["status"]} */ ("done") } : {}),
  };
  const info = flowLine(state, !open && !!state.placed, !!res.done, rules);
  if (open) {
    const moved = list.map((t) => (t.id === open.id ? { ...t, ...fields } : t));
    // Done on an issue of the objective's tag marks it there, and the issues waiting for it go on (#153), in the same write.
    const freed = releaseWaiting(res.done ? markObjective(moved, issue, "done") : moved, state);
    return { list: freed.list, error: res.error, info: [info, ...freed.lines].join("\n") };
  }
  const task = makeTask(list, { owner: "agent", status: "in_progress", agent: op._by }, now);
  return { list: [...list, { ...task, ...fields, kind: "flow" }], info };
}
