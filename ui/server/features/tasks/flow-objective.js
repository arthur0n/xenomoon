// The lines of a tagged objective (issue #129): which issue of the request moves now, which
// waits and behind whom. Pure list code, guidance only: nothing here refuses or writes. Op
// "next" with no issue and `summarize` both print these lines (tasks-store.js).
import {
  DISPLAY_NAMES,
  OWNER_STOPS,
  WAITING_ISSUE,
  allowedMoves,
  fromLegacyTitle,
} from "./flow-machine.js";
import { flowIssueOf, flowLine } from "./flow-task.js";
import { callerGoal } from "./tasks-store.session.js";
import { issueArg, issueLabel } from "../../../lib/issue-ref.js";
import { entryFlow, placesOf, placesTaken, projectBuildOutside } from "./more-work.js";
import { PROJECT_DIR } from "../../core/config.js";
import { readGithubSettings } from "../../../lib/project-settings.js";
import { answeredPreset, cardIssue } from "../../../lib/question-preset.js";
import { savedStop } from "../../../lib/question-preset.howfar.js";
import { routeStop, stopOfLabel } from "../../../lib/stop-points.js";
import { readWaysOfWorking } from "../../../lib/ways-of-working.js";
import { howFarRepo } from "./tasks-store.howfar.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** `n`: the tag entry's issue, a number or a repo key as text (#265).
 * @typedef {{ n: number | string, mark?: "done" | "dropped", open: boolean, state?: FlowState }} Row */

/** The bound project's flow rules for the guidance lines, read at each call like the store's
 * projectRules (tasks-store.js). A settings file or block that cannot be read reads as
 * noAgentPush ON: a guidance line never sends the agent to Publish when the store refuses ops.
 * @returns {import("./flow-task.js").ProjectRules} */
function guidanceRules() {
  try {
    return { noAgentPush: readGithubSettings(PROJECT_DIR)?.noAgentPush === true };
  } catch {
    return { noAgentPush: true };
  }
}

/** The issue's How far stop: the stop its flow saved when it entered Contract (#278, savedStop),
 * else (an issue that entered Contract before, or not yet) the newest answered "how-far" question
 * of the project's issues repo (resolved as the ask tool resolves it, so its questions match) and
 * this issue (#151), label → id (stopOfLabel); then on the project's route (routeStop). No saved
 * stop and no answer, an answer that is no label, an issue that is not a number, or a binding that
 * cannot be read → null, the rules of today. The store's moves (tasks-store.js) and the guidance
 * lines both read it here.
 * @param {Task[]} list @param {unknown} issue @returns {string | null} */
export function issueStop(list, issue) {
  const n = cardIssue(issue);
  if (n === undefined) return null;
  try {
    const saved = savedStop(list, String(n));
    if (saved) return routeStop(saved, readWaysOfWorking(PROJECT_DIR));
    // A repo key (#265): its answer is kept with its home, where the adopt pick writes it.
    const repo = howFarRepo(n);
    if (!repo) return null;
    const answer = answeredPreset(list, { preset: "how-far", repo, issue: n });
    return routeStop(stopOfLabel(answer), readWaysOfWorking(PROJECT_DIR));
  } catch {
    return null;
  }
}

/** The steps that write `main`, one issue at a time (flow-machine.js STEP_IDS "commit", "publish"). */
const TURN = new Set(["commit", "publish"]);

/** At an owner stop (flow-machine.js OWNER_STOPS). @param {Row} r */
const atOwnerStop = (r) => !!r.state && OWNER_STOPS.includes(r.state.at);
/** At Commit or Publish. @param {Row} r */
const inTurn = (r) => !!r.state && TURN.has(r.state.at);
/** At Commit/Publish or one move from it. @param {Row} r */
const nearTurn = (r) =>
  inTurn(r) || (!!r.state && allowedMoves(r.state).some((to) => TURN.has(to)));

/** Waiting for another issue (#153): not available to move, and it holds no place. @param {Row} r */
const waitsOnIssue = (r) => r.state?.at === WAITING_ISSUE;

/** The line of an issue waiting for another issue. @param {Row} r */
function waitingLine(r) {
  const on = r.state?.waitsFor ? issueLabel(r.state.waitsFor) : "another issue";
  const back = r.state?.from ? ` at ${DISPLAY_NAMES[r.state.from] ?? r.state.from}` : "";
  return `${issueLabel(r.n)} waits for ${on}: it goes on${back} by itself when ${on} reaches Waiting for the proof or Done; nothing to do now`;
}

/** The rows that may move now: every started issue goes on; serial → with none started, the
 * first issue; parallel → issues not started in tag order while fewer than `limit` places are
 * taken by the caller's issues (more-work.js placesTaken, #244, #271: the same count as the question; an
 * issue that only waits takes no place). An issue waiting for another issue is not available
 * (waitsOnIssue).
 * @param {Row[]} live @param {import("../../../lib/types.js").ObjectiveTag} tag
 * @param {number} taken the places taken @returns {Set<Row>} */
function movingRows(live, tag, taken) {
  const free = live.filter((r) => !waitsOnIssue(r));
  const moving = new Set(free.filter((r) => r.open));
  if (tag.shape === "serial") return moving.size ? moving : new Set(free.slice(0, 1));
  for (const r of free) {
    if (r.open || taken >= placesOf(tag)) continue;
    moving.add(r);
    taken += 1;
  }
  return moving;
}

/** The line of one moving issue: the owner queue first, then the Commit/Publish turn, then its
 * flow line, or how to start it. @param {Row} r @param {Row | undefined} asker @param {Row | undefined} holder
 * @param {import("./flow-task.js").ProjectRules} rules */
function movingLine(r, asker, holder, rules) {
  const s = r.state;
  if (r.open && !s)
    return `${issueLabel(r.n)} has an open flow task that cannot be read; the owner must remove it.`;
  if (!s) return `${issueLabel(r.n)} start: {op:"flow", issue:${issueArg(r.n)}, to:"screening"}`;
  if (atOwnerStop(r) && asker)
    return asker === r
      ? `${issueLabel(r.n)} needs your answer now (${DISPLAY_NAMES[s.at] ?? s.at})`
      : `${issueLabel(r.n)} waits behind ${issueLabel(asker.n)} for the owner's answer`;
  if (holder && holder !== r && nearTurn(r))
    return `${issueLabel(r.n)} waits behind ${issueLabel(holder.n)} for Commit/Publish; update from main before its turn`;
  return flowLine(s, false, false, rules);
}

/**
 * The lines of the open objective's tag, one per issue in tag order, or undefined when there
 * is no open objective or it has no tag. Marked issues read done/dropped; serial lets only the
 * first open issue move; parallel lets started issues and the first issues up to `limit` move;
 * among moving issues the first at an owner stop asks, the first at Commit/Publish holds the turn.
 * `rules` default to the project's (guidanceRules); each issue's line adds its How far stop
 * (issueStop) unless `rules` names one, so no line sends the agent past the stop.
 * With `session` (#271): that session's goal (callerGoal), and only its issues take places.
 * @param {Task[]} list @param {import("./flow-task.js").ProjectRules} [rules]
 * @param {string} [session] the caller's
 * @returns {string[] | undefined} */
export function objectiveLines(list, rules = guidanceRules(), session) {
  const tag = callerGoal(list, session)?.tag;
  if (!tag) return undefined;
  /** @type {Row[]} */
  const rows = tag.issues.map((i) => {
    const open = entryFlow(list, i);
    const state = open && (open.flow ?? fromLegacyTitle(open.title));
    // A resolved flow's own key (`x#85` for the entry 85) for every later lookup by issue.
    const n = open ? (flowIssueOf(open) ?? i.issue) : i.issue;
    return { n, mark: i.mark, open: !!open, ...(state ? { state } : {}) };
  });
  const live = rows.filter((r) => !r.mark);
  const taken = placesTaken(list, rules.buildOutside ?? projectBuildOutside(), session);
  const moving = movingRows(live, tag, taken);
  const order = live.filter((r) => moving.has(r));
  const asker = order.find(atOwnerStop);
  const holder = order.find(inTurn);
  const first = order[0] ?? live[0];
  return rows.map((r) => {
    if (r.mark) return `${issueLabel(r.n)} ${r.mark}`;
    if (waitsOnIssue(r)) return waitingLine(r);
    if (moving.has(r)) {
      const own = "stop" in rules ? rules : { ...rules, stop: issueStop(list, r.n) };
      return movingLine(r, asker, holder, own);
    }
    if (tag.shape === "serial")
      return `${issueLabel(r.n)} waits: serial, behind ${issueLabel(first?.n ?? "")}`;
    return `${issueLabel(r.n)} over the guideline of ${tag.limit} (guidance only, nothing is blocked)`;
  });
}
