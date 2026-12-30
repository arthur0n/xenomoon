// An outside landing applied to the board (#191): the landing code found a commit of the issue on
// main and moves that one flow task to Proof, with the commit, in one write. Update-only: it never
// starts a flow and skips a task that went away, was replaced or moved on since it was read.
import { PROJECT_DIR } from "../../core/config.js";
import { readBuildOutside } from "../../../lib/project-settings.js";
import { recheckSyncHold } from "../../../lib/repo-sync.js";
import { move, title as flowTitle } from "./flow-machine.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { findOpenFlow, issueKeyOf, releaseWaiting } from "./flow-task.js";
import { withLanding } from "./flow-task.landing.js";
import { OUTSIDE_SOURCES, needsBuildOutside } from "./flow-task.outside.js";
import { readPause } from "./pause.js";
import { readTasks, writeTasks } from "./tasks-store.js";
import { savedOnRelease } from "./tasks-store.howfar.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/** What the landing code read: the task it judged (`taskId`, the state it was at, `from`, the
 * `landAfter` the evidence was checked against, undefined when it had none) and the commit that
 * landed it; `outside`: every repo's commit when 2+ repos landed (#198), else absent;
 * `skippedSteps`: the steps the landing skipped (#340), absent when none.
 * @typedef {{ issue: string | number, taskId: string, from: string, landAfter: string | undefined, outside?: import("./flow-task.outside.js").OutsideRecord, skippedSteps?: string[] } & import("../../../lib/types.js").OutsideLanding} OutsideLand */

/** Why the open task `open` is not the attempt the landing code judged (another task, another
 * state, another landAfter), or undefined. @param {Task} open @param {OutsideLand} land
 * @param {string} key @returns {string | undefined} */
function staleOf(open, land, key) {
  const label = issueLabel(key);
  if (open.id !== land.taskId) return `${label}'s flow task is ${open.id} now, not ${land.taskId}`;
  const at = open.flow?.at;
  if (at !== land.from)
    return `${label} is at ${at ?? "an unreadable state"} now, not ${land.from}`;
  const after = open.flow?.landAfter;
  if (after !== land.landAfter) return `${label} must land after ${after ?? "nothing"} now, not ${land.landAfter ?? "nothing"} (a newer attempt)`; // prettier-ignore
  return undefined;
}

/** Why `land` is not applied to `list`, or undefined. @param {Task[]} list @param {OutsideLand} land
 * @returns {string | undefined} */
function skipOf(list, land) {
  const key = issueKeyOf(land.issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  if (!key || !open) return `${issueLabel(land.issue)} has no open flow task`;
  const stale = staleOf(open, land, key);
  if (stale) return stale;
  const at = String(open.flow?.at);
  if (!OUTSIDE_SOURCES.includes(at)) return `${issueLabel(key)} is at ${at}, which an outside landing does not leave`; // prettier-ignore
  if (needsBuildOutside(at) && !readBuildOutside(PROJECT_DIR))
    return `${issueLabel(key)} is at ${at === "plan" ? "Plan" : "Build"} and the project is not built outside the hub`; // prettier-ignore
  if (recheckSyncHold(PROJECT_DIR)) return "the install's sync hold is on";
  if (readPause(PROJECT_DIR)) return "the owner's pause is on";
  return undefined;
}

/**
 * Moves the flow task `land.taskId` of `land.issue` from `land.from` to Proof with `landing:
 * "merged"` and the commit as `outside`, and releases the issues waiting for it, in one write.
 * Skipped (nothing written, `skipped` says why) when that task is not open any more, another task
 * holds the issue, it is no longer at `land.from` or its landAfter is not `land.landAfter` any more, `land.from` is not Plan, Build or Ready, not
 * published (Plan and Build only in a project built outside the hub), or the sync hold or the owner's pause is on.
 * @param {OutsideLand} land
 * @returns {{ list: Task[], info: string } | { skipped: string }}
 */
export function landOutside(land) {
  const list = readTasks();
  const skipped = skipOf(list, land);
  if (skipped) return { skipped };
  const open = /** @type {Task} */ (list.find((t) => t.id === land.taskId));
  const { repo, ref, sha } = land;
  const res = withLanding(move(/** @type {any} */ (open.flow), "proof"), "merged", land.outside ?? { repo, ref, sha }, land.skippedSteps); // prettier-ignore
  if (!res.state) return { skipped: res.error ?? "the flow refused the move to Proof" };
  const state = res.state;
  const moved = list.map((t) => (t.id === open.id ? { ...t, flow: state, title: flowTitle(state) } : t)); // prettier-ignore
  const released = releaseWaiting(moved, state);
  // An issue the release returned to Contract saves its How far stop (#278).
  const freed = { ...released, list: savedOnRelease(list, released.list) };
  writeTasks(freed.list);
  const info = `${issueLabel(state.issue)} moved to Proof: ${ref} ${sha.slice(0, 12)} in ${repo} landed it.`;
  return { list: freed.list, info: [info, ...freed.lines].join("\n") };
}
