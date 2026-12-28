// A failed proof on a closed issue, and a closed issue put back into work (#232). Two parts of op
// "flow", both called in tasks-store.js flowMove, both read GitHub through ONE reader per move
// (publish-check.js issuesReader: one 30 s budget for every call):
//  - doneExit: Done's one exit, to Proof failed. The issue's Done task, still on the board, moves
//    there; one that already left the board starts again at Proof failed. Both only when the
//    newest proof comment says failed, and both clear the objective's done mark in the same save.
//  - reopenPlacement: a closed issue placed at a step (the first op "flow", or a call with the step
//    it already stands at, not Fix) is reopened on GitHub first. Its newest proof saying works or
//    none refuses it; no proof at all does not. GitHub that cannot be read refuses; only a
//    project with no GitHub repo goes on unread. Reads and normal moves never reopen.
import { DISPLAY_NAMES, DONE, STEP_IDS, move, title as flowTitle } from "./flow-machine.js";
import { FLOW_VERSION, findOpenFlow, flowIssueOf, flowLine, issueKeyOf, makeTask, markObjective, startRules, stateOf, withHolder } from "./flow-task.js"; // prettier-ignore
import { flowHoldRefusal, pauseHoldRefusal } from "./flow-task.holds.js";
import { issuesReader } from "./publish-check.js";
import { issueState, newestProof, reopenIfClosed } from "../../cli/issue-reopen.js";
import { issueArg, issueLabel } from "../../../lib/issue-ref.js";
import { withFailNotice } from "./proof-run.carry.js";
import { removedRefusal } from "./tasks-store.remove.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("./flow-task.js").ProjectRules} ProjectRules */
/** @typedef {import("./publish-check.js").PublishDeps} PublishDeps */
/** @typedef {{ issue?: string | number, to?: string, _by?: string }} FlowOpInput */

const FAILED = "proof-failed";

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** How to record the failed proof that opens the way back. @param {string} key */
const recordIt = (key) =>
  `record the failed proof on the issue first (\`issuekit record ${key} --kind proof\` with result failed)`;

/** Op "next"'s line on a Done issue: Done, and its one exit with its condition. @param {string} key */
export const doneLine = (key) =>
  `${issueLabel(key)} is Done; its flow task is closed.\nIts one exit: Proof failed ({op:"flow", issue:${issueArg(key)}, to:"${FAILED}"}), only when the newest proof comment on the issue says failed; ${recordIt(key)}.`;

/** The hold that refuses op "flow" (flow-task.holds.js: the owner's pause, then the sync hold),
 * checked in flowMove before Done's exit or a placement reads or reopens anything on GitHub.
 * @param {Task[]} list @param {FlowOpInput} op @param {ProjectRules} rules
 * @returns {string | undefined} */
export function flowMoveHold(list, op, rules) {
  const key = issueKeyOf(op.issue);
  // An issue the owner removed (#296): a late move of an agent makes no row and stops that work.
  const removed = key ? removedRefusal(list, key) : undefined;
  if (removed) return removed;
  return key ? flowHoldRefusal(key, !!findOpenFlow(list, key), op.to, rules) : pauseHoldRefusal(rules); // prettier-ignore
}

/** The issue's Done flow task on the board, its state read as the store reads it (stateOf, a
 * title-only task by its title): the open one when it stands at Done, else the newest done one.
 * @param {Task[]} list @param {string} key @param {Task | undefined} open @returns {Task | undefined} */
const doneTaskOf = (list, key, open) =>
  open ?? list.filter((t) => t.kind === "flow" && t.status === "done" && flowIssueOf(t) === key && stateOf(t)?.at === DONE).at(-1); // prettier-ignore

/** Why the newest proof of `key` does not open Done's exit, or undefined when it says failed.
 * @param {string} key @param {string} projectDir @param {PublishDeps | undefined} deps
 * @returns {string | undefined} */
function notFailed(key, projectDir, deps) {
  const head = `op "flow" refused: ${issueLabel(key)} leaves Done only for Proof failed, and only when its newest proof comment says failed`;
  let said;
  try {
    const reader = issuesReader(projectDir, deps, key);
    if (!reader) return `${head}; this project has no GitHub repo, so no proof comment is there.`;
    said = newestProof(reader.repo, reader.number, reader.gh);
  } catch (e) {
    return `${head}; the issue's comments cannot be read: ${why(e)}. Nothing was written; try again.`;
  }
  if (said === "failed") return undefined;
  return `${head}; ${said ? `it says ${said}` : "the issue has none"}. To take it back, ${recordIt(key)}, then send this move again.`;
}

/**
 * Op "flow" to Proof failed on an issue with no open flow task, or one whose state (stateOf) is
 * Done (Done's exit): undefined for any other op. The Done task on the board is moved by the machine's own Done → Proof failed and opened
 * again; with none, a new task starts at Proof failed. The objective's done mark is cleared in the
 * same list. Refused (nothing changed) unless the newest proof comment says failed.
 * @param {Task[]} list @param {FlowOpInput} op @param {string} now
 * @param {ProjectRules & { session?: string }} rules `session`: the agent's, which then holds the
 *   flow (#271); none (the owner's pick, the server's own move): the holder stays as it is
 * @param {string} projectDir @param {PublishDeps} [deps]
 * @returns {{ list: Task[], error?: string, info?: string } | undefined} */
export function doneExit(list, op, now, rules, projectDir, deps) {
  const key = issueKeyOf(op.issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  if (op.to !== FAILED || !key || (open && stateOf(open)?.at !== DONE)) return undefined;
  const refused = notFailed(key, projectDir, deps);
  if (refused) return { list, error: refused };
  const done = doneTaskOf(list, key, open);
  const current = stateOf(done);
  const moved = current ? move(current, FAILED).state : undefined;
  /** @type {FlowState} */
  const base = moved ?? { issue: key, at: FAILED, triage: 0, fix: 0, prFix: 0, v: FLOW_VERSION };
  // The failed proof's laptop notice (#241); the agent's session that reopens it holds it (#271).
  const flow = withHolder(withFailNotice(current, base, now), rules.session);
  const fields = { flow, title: flowTitle(flow), status: /** @type {Task["status"]} */ ("in_progress") }; // prettier-ignore
  const next = done
    ? list.map((t) => (t === done ? { ...t, ...fields } : t))
    : [...list, { ...makeTask(list, { owner: "agent", agent: op._by }, now), ...fields, kind: /** @type {const} */ ("flow") }]; // prettier-ignore
  const from = done
    ? "its Done task is open again"
    : "its Done task had left the board, so a new one starts";
  return { list: markObjective(next, key, null), info: `${issueLabel(key)} leaves Done for Proof failed: ${from}.\n${flowLine(flow, false, false, rules)}` }; // prettier-ignore
}

/** The step op places the issue at, or undefined when the op is no placement: the first op "flow"
 * of the issue that would start it (startRules), or a call with the step its open flow stands at
 * (never Fix: that call counts a round).
 * @param {Task[]} list @param {FlowOpInput} op @param {ProjectRules} rules
 * @returns {{ key: string, step: string, stay: boolean } | undefined} */
function placementOf(list, op, rules) {
  const key = issueKeyOf(op.issue);
  if (!key) return undefined;
  const open = findOpenFlow(list, key);
  if (!open) {
    const started = startRules(key, op.to, rules).state;
    return started ? { key, step: started.at, stay: false } : undefined;
  }
  const at = open.flow?.at;
  const same = at && op.to === at && STEP_IDS.includes(at) && at !== "fix";
  return same ? { key, step: at, stay: true } : undefined;
}

/**
 * A closed issue placed at a step is reopened on GitHub before the board takes it (flowMove).
 * `stop`: the op's answer, nothing written: refused, or the call named the step the issue already
 * stands at, so the board does not change. `note`: reopened, said before the move's status line.
 * Neither: no placement, an issue that is not closed, or a project with no GitHub repo.
 * @param {Task[]} list @param {FlowOpInput} op @param {ProjectRules} rules @param {string} projectDir
 * @param {PublishDeps} [deps]
 * @returns {{ stop?: { list: Task[], error?: string, info?: string }, note?: string }} */
export function reopenPlacement(list, op, rules, projectDir, deps) {
  const r = placementReopen(list, op, rules, projectDir, deps);
  if (!r) return {};
  if ("error" in r) return { stop: { list, error: r.error } };
  return r.stay ? { stop: { list, info: r.note } } : { note: r.note };
}

/** A result of op "flow" with the reopen's note first. @template {{ info?: string }} R
 * @param {R} res @param {string | undefined} note @returns {R} */
export const withReopenNote = (res, note) =>
  note ? { ...res, info: [note, res.info].filter(Boolean).join("\n") } : res;

/** reopenPlacement's reading and reopen. @param {Task[]} list @param {FlowOpInput} op
 * @param {ProjectRules} rules @param {string} projectDir @param {PublishDeps} [deps]
 * @returns {{ error: string } | { note: string, stay: boolean } | undefined} */
function placementReopen(list, op, rules, projectDir, deps) {
  const p = placementOf(list, op, rules);
  if (!p) return undefined;
  const head = `op "flow" refused: ${issueLabel(p.key)} cannot be placed at ${DISPLAY_NAMES[p.step] ?? p.step}`;
  try {
    const reader = issuesReader(projectDir, deps, p.key);
    if (!reader) return undefined;
    const { repo, gh, number } = reader;
    if (issueState(repo, number, gh) !== "CLOSED") return undefined;
    const said = newestProof(repo, number, gh);
    if (said === "works" || said === "none")
      return { error: `${head}: it is closed on GitHub and its newest proof says ${said}, so its work is finished. A gap found after close is a failed proof: ${recordIt(p.key)}.` }; // prettier-ignore
    reopenIfClosed(repo, number, gh, "CLOSED");
    const note = `${issueLabel(p.key)} was closed on ${repo} and is reopened there.`;
    const open = findOpenFlow(list, p.key)?.flow;
    return { note: p.stay && open ? `${note}\n${flowLine(open, false, false, rules)}` : note, stay: p.stay }; // prettier-ignore
  } catch (e) {
    return { error: `${head}: its GitHub issue cannot be read or reopened: ${why(e)}. Nothing was written; try again.` }; // prettier-ignore
  }
}
