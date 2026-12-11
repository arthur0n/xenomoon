// The owner's "Merge as it is" on the wait card of a Publish review (#164). The store hands the
// pick back as `accept` (tasks-store.wait.js acceptOf) with the card still open; this module owns
// the I/O: it reads the issue's pull request (in the issue's tree, as the review read it), checks
// that the newest receipt of the card's head is still that "fix" review and that the head did not
// move, posts the "accepted" receipt, and only then answers the card and returns the issue to
// Publish (tasks-store.review.js writeAcceptance); a card that no longer matches is closed with
// why and the issue returned to Publish for a new review. The orchestrator is told only what it
// must do.
import { formatReviewReceipt, newestReceiptOf, sameCounts } from "../../lib/merge-decision.js";
import { PROJECT_DIR } from "../core/config.js";
import { acceptRefusal, writeAcceptance } from "../features/tasks/tasks-store.review.js";
import { defaultGh } from "./codex-tool.pr-review.js";
import { parseJson } from "./publish-parts.io.js";
import { locateIssueTree } from "./publish-tool.ctx.js";

/** @typedef {import("../features/tasks/tasks-store.wait.js").AcceptPick} AcceptPick */
/** @typedef {import("../../lib/merge-decision.js").ReviewCounts} ReviewCounts */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** @typedef {{ send: (obj: import("../../lib/types.js").OutMsg) => void, push: (msg: SDKUserMessage) => void }} AcceptIo */
/** Everything read or written; each has a real default.
 * @typedef {{ gh?: import("./codex-tool.pr-review.js").PrGh, locate?: (issue: string, projectDir: string) => ReturnType<typeof locateIssueTree>,
 *   projectDir?: string, write?: typeof writeAcceptance, refusal?: typeof acceptRefusal }} AcceptDeps */

/** A refused acceptance: the card stays open; the page gets its buttons back (`task_refused`) and
 * the owner the reason as a status line. @param {AcceptPick} accept @param {AcceptIo} io
 * @param {string} text @returns {{ accepted: false, text: string }} */
function refuse(accept, io, text) {
  io.send({ type: "task_refused", id: accept.card });
  io.send({ type: "status", text });
  return { accepted: false, text };
}

/** @param {string} text @returns {SDKUserMessage} */
const turn = (text) => ({
  type: "user",
  parent_tool_use_id: null,
  message: { role: "user", content: [{ type: "text", text }] },
});

/** The issue's pull request as gh reads it in the issue's tree: number, head, comment bodies.
 * @param {AcceptPick} accept @param {Required<AcceptDeps>} d
 * @returns {{ pr: number, head: string, comments: unknown[], cwd: string } | { error: string }} */
function readPr(accept, d) {
  const tree = d.locate(accept.issue, d.projectDir);
  if ("error" in tree) return { error: `the work of #${accept.issue} cannot be found: ${tree.error}` }; // prettier-ignore
  const r = d.gh(["pr", "view", "--json", "number,headRefOid,comments"], { cwd: tree.worktree });
  const v = /** @type {import("./publish-parts.io.js").GhPr | null} */ (r.code === 0 ? parseJson(r.stdout) : null); // prettier-ignore
  const pr = Number(v?.number);
  if (!v || !Number.isSafeInteger(pr) || pr <= 0 || typeof v.headRefOid !== "string" || !Array.isArray(v.comments)) // prettier-ignore
    return { error: `the pull request of #${accept.issue} cannot be read (gh exit ${r.code}${r.stderr.trim() ? `: ${r.stderr.trim().slice(0, 300)}` : ""})` }; // prettier-ignore
  const comments = v.comments.map((c) => c?.body);
  return { pr, head: v.headRefOid.toLowerCase(), comments, cwd: tree.worktree };
}

/** Why the card no longer matches the pull request (the note the card is closed with), or null
 * when the acceptance may go on.
 * @param {AcceptPick} accept @param {{ head: string, comments: unknown[] }} pr */
function mismatch(accept, pr) {
  if (pr.head !== accept.head) return "the pull request has a new commit";
  const mine = newestReceiptOf(pr.comments, accept.head);
  if (mine?.verdict !== "fix" || !sameCounts(mine.counts, accept.counts))
    return "the review changed since this card was made";
  return null;
}

/** The card no longer matches the pull request (`why`): nothing is accepted; in one store write
 * the card is closed with `why`, the kept review cleared and the issue back at Publish, so a
 * publish call reviews the current commit. @param {AcceptPick} accept @param {string} why
 * @param {AcceptIo} io @param {Required<AcceptDeps>} d @returns {{ accepted: false, text: string }} */
function returnUnaccepted(accept, why, io, d) {
  const w = d.write(accept, why);
  io.send({ type: "tasks", tasks: w.list });
  if (w.error) return refuse(accept, io, `Merge as it is: nothing was accepted, ${why}. ${w.error}`); // prettier-ignore
  const text = `Merge as it is: nothing was accepted, ${why}. #${accept.issue} is back at Publish for a new review.`; // prettier-ignore
  io.send({ type: "status", text });
  io.push(turn(`[Owner picked "Merge as it is" on card ${accept.card} of #${accept.issue}]\n\nNothing was accepted because ${why}. Call the publish tool for #${accept.issue} (it reviews the current commit and opens a new card if it still finds serious problems).`)); // prettier-ignore
  return { accepted: false, text };
}

/**
 * The owner picked "Merge as it is" (`accept` from applyTaskOp). On a match the "accepted"
 * receipt is posted, then the card answered and the issue back at Publish in one store write,
 * then the orchestrator is told to call publish. When the card no longer matches the pull request
 * the card is closed with why, the kept review cleared and the issue back at Publish
 * (returnUnaccepted). A pull request that cannot be read or a failed post keeps the card open with
 * the error as a status line. Synchronous (gh through spawnSync, as the review's receipt).
 * @param {AcceptPick} accept @param {AcceptIo} io @param {AcceptDeps} [deps]
 * @returns {{ accepted: boolean, text: string }}
 */
export function acceptReview(accept, io, deps = {}) {
  /** @type {Required<AcceptDeps>} */
  const d = {
    gh: deps.gh ?? defaultGh,
    locate: deps.locate ?? ((issue, dir) => locateIssueTree(issue, dir)),
    projectDir: deps.projectDir ?? PROJECT_DIR,
    write: deps.write ?? writeAcceptance,
    refusal: deps.refusal ?? acceptRefusal,
  };
  const short = accept.head.slice(0, 12);
  // The kept review is no longer the one the card shows: nothing to read, nothing accepted.
  if (accept.why) return returnUnaccepted(accept, accept.why, io, d);
  const pr = readPr(accept, d);
  if ("error" in pr) return refuse(accept, io, `Merge as it is: nothing was accepted, ${pr.error}. The card stays open.`); // prettier-ignore
  const why = mismatch(accept, pr);
  if (why) return returnUnaccepted(accept, why, io, d);
  // The board's own refusal of the return to Publish (the owner's pause, the sync hold, a rule)
  // comes before the post: nothing is posted that the board would not record.
  const held = d.refusal(accept);
  if (held) return refuse(accept, io, `Merge as it is: nothing was accepted. ${held} The card stays open.`); // prettier-ignore
  const body = formatReviewReceipt({ sha: accept.head, verdict: "accepted", counts: accept.counts }); // prettier-ignore
  const r = d.gh(["pr", "comment", String(pr.pr), "--body-file", "-"], { cwd: pr.cwd, input: body }); // prettier-ignore
  if (r.code !== 0)
    return refuse(accept, io, `Merge as it is: the acceptance could not be posted on pull request #${pr.pr} (gh exit ${r.code}${r.stderr.trim() ? `: ${r.stderr.trim().slice(0, 300)}` : ""}). The card stays open.`); // prettier-ignore
  const w = d.write(accept);
  io.send({ type: "tasks", tasks: w.list });
  if (w.error) return refuse(accept, io, `Merge as it is: the acceptance is posted on pull request #${pr.pr}, but ${w.error}`); // prettier-ignore
  const text = `Merge as it is: the owner accepted the review's findings on commit ${short}; #${accept.issue} is back at Publish.`; // prettier-ignore
  io.send({ type: "status", text });
  io.push(turn(`[Owner picked "Merge as it is" on card ${accept.card} of #${accept.issue}]\n\nThe owner accepted the review's findings on commit ${short}; call the publish tool for #${accept.issue}.`)); // prettier-ignore
  return { accepted: true, text };
}
