// The Proof of an outside landing (#191), tracked apart from the move: a due Proof (an open flow at
// Proof with `outside` set) gets one turn naming the repo, ref and sha, sent to an idle session (with
// no session at all, one is started); never while busy; sent again 30 minutes later at the earliest.
// The same delivery starts a proof built in the hub (#241) after 5 minutes with no move, once its
// deploy is finished; both read and write the proof run (proof-run.js): 3 starts, then one notice.
import { heldByOther, isOpenFlow } from "../../../lib/flow-key.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { outsideList } from "./flow-task.outside.js";
import { shq } from "../../../lib/shell.js";
import { openQuestionOn } from "../../core/issue-work.js";
import { HELD_START, PROOF_QUIET_MS, PROOF_TRIES, hubProofDue, proofStartText, proofStartable, stoppedNotice, triesOf } from "./proof-run.js"; // prettier-ignore

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").ProofRun} ProofRun */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** A session as the delivery sees it (a LiveSession fits); `id`: its SDK id, the name the board
 * gives a session (#241, #327; null until the SDK names it).
 * @typedef {{ busy: { value: boolean }, done: boolean, id?: string | null, inbox: { push: (m: SDKUserMessage) => void, readonly closed?: boolean } }} ProofTarget */

/** How long a sent Proof turn waits before it is sent again (the flow still at Proof). */
export const PROOF_RETRY_MS = 30 * 60_000;

/** The delivery key of a due Proof: the task and every landed sha (#198). @param {Task} t */
const proofKey = (t) =>
  `${t.id}:${outsideList(t.flow ?? {})
    .map((o) => o.sha)
    .join(",")}`;

/** The Proof turn's text for a flow at Proof with `outside` set: every repo's commit (#198).
 * @param {FlowState} flow */
export function proofText(flow) {
  const all = outsideList(flow);
  const one = all.length === 1;
  const commits = all.map((o) => `commit ${o.sha} on ${o.ref} in ${o.repo}`).join("; ");
  const trees = all.map((o) => `\`cd ${shq(o.repo)} && issuekit worktree ${flow.issue} --at ${o.sha}\``).join(", "); // prettier-ignore
  const label = issueLabel(flow.issue);
  // #340: code that skipped Design is checked against the contract's Proof line; a passing proof of
  // the same commit (one repo: its full id in the Revision) is not run again.
  const noDesign = flow.design ? [] : [`${label} has no approved Design: check the work against the Proof line of its contract.`]; // prettier-ignore
  const reuse = one ? [`A proof comment on ${label} that says works and whose Revision holds the full id ${all[0]?.sha} is reused: no new run, write the result from it. Else the proof runs.`] : []; // prettier-ignore
  return [
    `[Proof] ${label} was built outside the hub and landed: ${commits}. It is at Proof on the board.`,
    ...noDesign,
    ...reuse,
    `Run Proof for ${label} now, on exactly ${one ? "that commit" : "those commits"}: make a detached worktree at ${one ? "it" : "each"} (${trees}; a hand-typed git worktree add is refused), then send a helper agent (uat-runner) to check the work there against the issue's contract.`,
    `The helper deletes the ${one ? "worktree" : "worktrees"} as its very last step, every time it ends, also on an early stop (BLOCKED): first it saves the evidence outside the folder, then it deletes the whole folder with \`git -C <repo> worktree remove --force <folder>\`, as issuekit prints it.`,
    `The main session never deletes a proof folder. No helper ran: send one to delete it. A failed delete is reported; the issue goes on, the owner is not asked.`,
    `Works: write the result, close the GitHub issue and move ${issueLabel(flow.issue)} to Done, with no question to the owner except the go-live card of plugin/docs/flow/proof.md; say it in the report. Does not work, or only part of it: move it to Proof failed with what is missing.`,
  ].join("\n");
}

/** @param {string} text @returns {SDKUserMessage} */
const userTurn = (text) => ({
  type: "user",
  parent_tool_use_id: null,
  message: { role: "user", content: [{ type: "text", text }] },
});

/** @typedef {(issue: string, fn: (run: ProofRun | undefined) => ProofRun) => { list: Task[] } | { error: string }} WriteRun */
/** One start checked and counted in one write (tasks-store.proof-run.js recordProofStart).
 * @typedef {(issue: string, session: string | undefined, now: string, works: (key: string) => boolean, isLive: (key: string) => boolean) => { list: Task[] } | { error: string }} RecordStart */
/**
 * @typedef {{ sessions: () => ProofTarget[], startSession: () => ProofTarget, now: () => number,
 *   paused: () => boolean, log?: (line: string) => void, deployed?: (issue: string) => Promise<boolean>,
 *   readTasks?: () => Task[], writeRun?: WriteRun, recordStart?: RecordStart,
 *   broadcast?: (obj: { type: "tasks", tasks: Task[] }) => void }} DeliveryDeps
 */

/**
 * The Proof delivery: `deliver(list)` sends the due Proofs of the board `list`: an outside landing
 * at Proof (#191), and a proof built in the hub (#241, hubProofDue) once it sat PROOF_QUIET_MS with
 * no move and its deploy is finished (`deployed`; the board is read again after that wait). Both
 * read the proof run first (proofStartable): after PROOF_TRIES starts nothing is sent and one
 * notice is raised on the run; while the run's session works nothing is sent. At most one Proof
 * turn per session a round, only to a session that is not busy (the run's own session first); with
 * no live session at all one is started (`startSession`). Every start is checked and counted on the
 * current board before it is pushed (`recordStart`); a refused one sends nothing. The notice goes through `writeRun`.
 * An outside landing (task id + sha) is sent again only after PROOF_RETRY_MS. Nothing is sent while
 * the owner's pause is on.
 * @param {DeliveryDeps} deps
 */
export function makeProofDelivery(deps) {
  const log =
    deps.log ??
    ((line) => {
      console.log(`[outside-landing] ${line}`);
    });
  /** @type {WriteRun} */
  const writeRun = deps.writeRun ?? (() => ({ error: "no proof-run writer" }));
  /** @type {RecordStart} */
  const recordStart = deps.recordStart ?? (() => ({ error: "no proof-start writer" }));
  const iso = () => new Date(deps.now()).toISOString();
  /** When each landing's Proof turn was last sent. @type {Map<string, number>} */
  const sent = new Map();
  /** Since when each hub-built proof is unchanged (its state and run). @type {Map<string, { sig: string, since: number }>} */
  const seen = new Map();
  /** @param {WriteRun} fn @param {string} issue @param {(run: ProofRun | undefined) => ProofRun} change */
  const write = (fn, issue, change) => {
    const w = fn(issue, change);
    if ("error" in w) log(`${issueLabel(issue)}: proof run not written: ${w.error}`);
    else deps.broadcast?.({ type: "tasks", tasks: w.list });
  };
  /** May the proof of `t` start (the run read first)? After PROOF_TRIES starts the notice is raised once.
   * @param {Task} t @param {ProofTarget[]} live */
  const mayStart = (t, live) => {
    const flow = /** @type {FlowState} */ (t.flow);
    const works = (/** @type {string} */ id) => live.some((s) => s.id === id && s.busy.value);
    if (proofStartable(t, works) !== false) return true;
    if (triesOf(flow.proofRun) >= PROOF_TRIES && !flow.proofRun?.notice) {
      const text = stoppedNotice(flow.issue);
      write(writeRun, flow.issue, (run) => ({ ...(run ?? { tries: PROOF_TRIES }), notice: { at: iso(), text } })); // prettier-ignore
      log(text);
    }
    return false;
  };
  /** Push `text` to a free session (the run's own first), started when none is live; the start written.
   * @param {Task} t @param {string} text @param {Set<ProofTarget>} used
   * @returns {"sent" | "skip" | "end"} skip: no free session may take this issue (its holder works,
   *   #271), the next one is tried; end: no session is free, the round ends */
  const send = (t, text, used) => {
    const flow = /** @type {FlowState} */ (t.flow);
    const live = deps.sessions().filter((s) => !s.done && !s.inbox.closed);
    // Another live session's issue never goes to this one (#271): only its holder may get it.
    const isLive = (/** @type {string} */ k) => live.some((s) => s.id === k);
    const mine = (/** @type {ProofTarget} */ s) => !heldByOther([t], flow.issue, s.id ?? undefined, isLive); // prettier-ignore
    const idle = live.filter((s) => !s.busy.value && !used.has(s));
    const free = idle.filter(mine);
    const own = free.find((s) => s.id && s.id === flow.proofRun?.session);
    const target = own ?? free[0] ?? (live.length ? null : deps.startSession());
    if (!target) return idle.length ? "skip" : "end";
    // The start checked and counted on the current board first (#241); a refused one sends nothing.
    const works = (/** @type {string} */ id) => live.some((s) => s.id === id && s.busy.value);
    // Another live session may hold the issue by now (#271): refused there, the issue is skipped.
    const w = recordStart(flow.issue, target.id ?? undefined, iso(), works, isLive);
    if ("error" in w) {
      log(`${issueLabel(flow.issue)}: proof start not sent: ${w.error}`);
      return w.error.includes(HELD_START) ? "skip" : "sent";
    }
    deps.broadcast?.({ type: "tasks", tasks: w.list });
    target.inbox.push(userTurn(text));
    used.add(target);
    return "sent";
  };
  /** The outside landings' Proof turns (#191). @param {Task[]} due @param {Set<ProofTarget>} used
   * @returns {boolean} false: no session is free, the round ends (an issue whose holder works is skipped) */
  const sendOutside = (due, used) => {
    for (const t of due) {
      const flow = /** @type {FlowState} */ (t.flow);
      const key = proofKey(t);
      const last = sent.get(key);
      if (last !== undefined && deps.now() - last < PROOF_RETRY_MS) continue;
      if (!mayStart(t, deps.sessions())) continue;
      const r = send(t, proofText(flow), used);
      if (r === "end") return false;
      if (r === "skip") continue;
      sent.set(key, deps.now());
      log(`${issueLabel(flow.issue)}: Proof turn sent (${outsideList(flow).map((o) => o.sha.slice(0, 12)).join(", ")})`); // prettier-ignore
    }
    return true;
  };
  /** The hub-built proofs' starts (#241); one with an open board question that may be about it
   * waits for the owner's answer, nothing is sent (#273). @param {Task[]} list the board
   * @param {Task[]} hub @param {Set<ProofTarget>} used */
  const startHub = async (list, hub, used) => {
    for (const t of hub) {
      if (!quietLongEnough(seen, t, deps.now()) || !mayStart(t, deps.sessions())) continue;
      const issue = /** @type {FlowState} */ (t.flow).issue;
      if (deps.deployed && !(await deps.deployed(issue))) continue;
      // Read again after the wait: the issue may have moved, or another start or question came meanwhile.
      const board = deps.readTasks ? deps.readTasks() : list;
      const fresh = board.find((x) => x.id === t.id);
      if (!fresh || sigOf(fresh) !== sigOf(t) || deps.paused()) continue;
      if (board.some((q) => openQuestionOn(q, issue, fresh.flow?.session))) continue;
      const r = send(fresh, proofStartText(/** @type {FlowState} */ (fresh.flow)), used);
      if (r === "end") return;
      if (r === "skip") continue;
      log(`${issueLabel(issue)}: proof started by the hub`);
    }
  };
  /** @param {Task[]} list */
  return async function deliver(list) {
    const due = list.filter((t) => isOpenFlow(t) && t.flow?.at === "proof" && outsideList(t.flow).length); // prettier-ignore
    const keys = new Set(due.map(proofKey));
    for (const k of sent.keys()) if (!keys.has(k)) sent.delete(k);
    const hub = list.filter(hubProofDue);
    noteSeen(seen, hub, deps.now());
    if ((!due.length && !hub.length) || deps.paused()) return;
    /** @type {Set<ProofTarget>} */
    const used = new Set();
    if (sendOutside(due, used)) await startHub(list, hub, used);
  };
}

/** What a move or a start changes on a hub-built proof. @param {Task} t */
const sigOf = (t) => `${t.flow?.at}|${triesOf(t.flow?.proofRun)}|${t.flow?.proofRun?.at ?? ""}`;

/** Each hub-built proof's unchanged-since time, from this round's board; the others leave.
 * @param {Map<string, { sig: string, since: number }>} seen @param {Task[]} hub @param {number} now */
function noteSeen(seen, hub, now) {
  const ids = new Set(hub.map((t) => t.id));
  for (const id of seen.keys()) if (!ids.has(id)) seen.delete(id);
  for (const t of hub) {
    const sig = sigOf(t);
    if (seen.get(t.id)?.sig !== sig) seen.set(t.id, { sig, since: now });
  }
}

/** Did `t` sit PROOF_QUIET_MS with no move, and as long since its last start?
 * @param {Map<string, { sig: string, since: number }>} seen @param {Task} t @param {number} now */
function quietLongEnough(seen, t, now) {
  const last = Date.parse(t.flow?.proofRun?.at ?? "") || 0;
  const since = Math.max(seen.get(t.id)?.since ?? now, last);
  return now - since >= PROOF_QUIET_MS;
}
