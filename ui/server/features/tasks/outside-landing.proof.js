// The Proof of an outside landing (#191), tracked apart from the move: a due Proof (an open flow at
// Proof with `outside` set) gets one turn naming the repo, ref and sha, sent to an idle session (with
// no session at all, one is started); never while busy; sent again 30 minutes later at the earliest.
import { isOpenFlow } from "../../../lib/flow-key.js";
import { outsideList } from "./flow-task.outside.js";
import { shq } from "../../../lib/shell.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** A session as the delivery sees it (a LiveSession fits).
 * @typedef {{ busy: { value: boolean }, done: boolean, inbox: { push: (m: SDKUserMessage) => void, readonly closed?: boolean } }} ProofTarget */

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
  return [
    `[Proof] #${flow.issue} was built outside the hub and landed: ${commits}. It is at Proof on the board.`,
    `Run Proof for #${flow.issue} now, on exactly ${one ? "that commit" : "those commits"}: make a detached worktree at ${one ? "it" : "each"} (${trees}; a hand-typed git worktree add is refused), check the work there against the issue's contract, then remove the ${one ? "worktree" : "worktrees"} with the \`git -C <repo> worktree remove <folder>\` issuekit prints.`,
    `Works: write the result, close the GitHub issue and move #${flow.issue} to Done, with no question to the owner; say it in the report. Does not work, or only part of it: move it to Proof failed with what is missing.`,
  ].join("\n");
}

/** @param {string} text @returns {SDKUserMessage} */
const userTurn = (text) => ({
  type: "user",
  parent_tool_use_id: null,
  message: { role: "user", content: [{ type: "text", text }] },
});

/**
 * The Proof delivery: `deliver(list)` sends the due Proofs of the board `list`. At most one Proof
 * turn per session a round, only to a session that is not busy; with no live session at all one is
 * started (`startSession`), so a boot with no page still runs Proof. A landing (task id + sha) is
 * sent once, then again only after PROOF_RETRY_MS while it is still due. Nothing is sent while the
 * owner's pause is on.
 * @param {{ sessions: () => ProofTarget[], startSession: () => ProofTarget, now: () => number, paused: () => boolean, log?: (line: string) => void }} deps
 */
export function makeProofDelivery(deps) {
  const log =
    deps.log ??
    ((line) => {
      console.log(`[outside-landing] ${line}`);
    });
  /** When each landing's Proof turn was last sent. @type {Map<string, number>} */
  const sent = new Map();
  /** @param {Task[]} list */
  return function deliver(list) {
    const due = list.filter((t) => isOpenFlow(t) && t.flow?.at === "proof" && outsideList(t.flow).length); // prettier-ignore
    const keys = new Set(due.map(proofKey));
    for (const k of sent.keys()) if (!keys.has(k)) sent.delete(k);
    if (!due.length || deps.paused()) return;
    /** @type {Set<ProofTarget>} */
    const used = new Set();
    for (const t of due) {
      const flow = /** @type {FlowState} */ (t.flow);
      const key = proofKey(t);
      const last = sent.get(key);
      if (last !== undefined && deps.now() - last < PROOF_RETRY_MS) continue;
      const live = deps.sessions().filter((s) => !s.done && !s.inbox.closed);
      const idle = live.find((s) => !s.busy.value && !used.has(s));
      const target = idle ?? (live.length ? null : deps.startSession());
      if (!target) return;
      target.inbox.push(userTurn(proofText(flow)));
      used.add(target);
      sent.set(key, deps.now());
      log(`#${flow.issue}: Proof turn sent (${outsideList(flow).map((o) => o.sha.slice(0, 12)).join(", ")})`); // prettier-ignore
    }
  };
}
