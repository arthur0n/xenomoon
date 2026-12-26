// The owner's "Merge as it is" on the wait card of a Publish review (#164). The store hands the
// pick back as `accept` (tasks-store.wait.js acceptOf) with the card still open; this module owns
// the I/O: it reads the issue's pull request (in the issue's tree, as the review read it), checks
// that the newest receipt of the card's head is still that "fix" review and that the head did not
// move, posts the "accepted" receipt, and only then answers the card and returns the issue to
// Publish (tasks-store.review.js writeAcceptance); a card that no longer matches is closed with
// why and the issue returned to Publish for a new review. The orchestrator is told only what it
// must do.
import { issueLabel } from "../../lib/issue-ref.js";
import { formatReviewReceipt, newestReceiptOf, sameCounts } from "../../lib/merge-decision.js";
import { PROJECT_DIR } from "../core/config.js";
import { acceptRefusal, writeAcceptance } from "../features/tasks/tasks-store.review.js";
import { pickLabel } from "../features/tasks/tasks-store.wait.main.js";
import { defaultGh } from "./codex-tool.pr-review.js";
import { parseJson } from "./publish-parts.io.js";
import { locateIssueTrees, treeFor } from "../cli/issue-tree.js";

/** @typedef {import("../features/tasks/tasks-store.wait.js").AcceptPick} AcceptPick */
/** @typedef {import("../../lib/merge-decision.js").ReviewCounts} ReviewCounts */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** @typedef {{ send: (obj: import("../../lib/types.js").OutMsg) => void, push: (msg: SDKUserMessage) => void }} AcceptIo */
/** Everything read or written; each has a real default.
 * @typedef {{ gh?: import("./codex-tool.pr-review.js").PrGh, locate?: (issue: string, projectDir: string) => Parameters<typeof treeFor>[0],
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

/** The pull request the card is about as gh reads it: number, head, comment bodies. The issue's
 * own pull request by branch in the issue's tree (#164); a develop → main pull request (#189,
 * `mainPr`) by its number in the main checkout.
 * @param {AcceptPick} accept @param {Required<AcceptDeps>} d
 * @returns {{ pr: number, head: string, comments: unknown[], cwd: string } | { error: string }} */
function readPr(accept, d) {
  const at = whereOf(accept, d);
  if ("error" in at) return at;
  const r = d.gh(["pr", "view", ...at.which, "--json", "number,headRefOid,comments"], { cwd: at.cwd }); // prettier-ignore
  const v = /** @type {import("./publish-parts.io.js").GhPr | null} */ (r.code === 0 ? parseJson(r.stdout) : null); // prettier-ignore
  const pr = Number(v?.number);
  if (!v || !Number.isSafeInteger(pr) || pr <= 0 || typeof v.headRefOid !== "string" || !Array.isArray(v.comments)) // prettier-ignore
    return { error: `${at.name} cannot be read (gh exit ${r.code}${r.stderr.trim() ? `: ${r.stderr.trim().slice(0, 300)}` : ""})` }; // prettier-ignore
  if (accept.mainPr && pr !== accept.mainPr) return { error: `${at.name} cannot be read (gh answered #${pr})` }; // prettier-ignore
  const comments = v.comments.map((c) => c?.body);
  return { pr, head: v.headRefOid.toLowerCase(), comments, cwd: at.cwd };
}

/** Where readPr reads: the folder, the pull request named to gh (none: the tree's branch), and
 * its name in an error. The tree is that of the pick's repo (#198; none: the project's one repo).
 * @param {AcceptPick} accept @param {Required<AcceptDeps>} d
 * @returns {{ cwd: string, which: string[], name: string } | { error: string }} */
function whereOf(accept, d) {
  const tree = treeFor(d.locate(accept.issue, d.projectDir), accept.repo, accept.issue);
  const lost = { error: `the work of ${issueLabel(accept.issue)} cannot be found: ${"error" in tree ? tree.error : "no main checkout"}` }; // prettier-ignore
  if (!accept.mainPr) return "error" in tree ? lost : { cwd: tree.worktree, which: [], name: `the pull request of ${issueLabel(accept.issue)}` }; // prettier-ignore
  return tree.main ? { cwd: tree.main, which: [String(accept.mainPr)], name: `the develop → main pull request #${accept.mainPr}` } : lost; // prettier-ignore
}

/** Why the card no longer matches the pull request (the note the card is closed with), or null
 * when the acceptance may go on. "Merge as it is" on a develop → main card also goes on over a
 * "declined" of the same review (another issue's card declined that head): it is the newer
 * acceptance that clears the decline (#189).
 * @param {AcceptPick} accept @param {{ head: string, comments: unknown[] }} pr */
function mismatch(accept, pr) {
  if (pr.head !== accept.head) return "the pull request has a new commit";
  const mine = newestReceiptOf(pr.comments, accept.head);
  const shown = mine?.verdict === "fix" || (mine?.verdict === "declined" && !!accept.mainPr && !accept.decline); // prettier-ignore
  if (!mine || !shown || !sameCounts(mine.counts, accept.counts))
    return "the review changed since this card was made";
  return null;
}

/** The card no longer matches the pull request (`why`): nothing is accepted; in one store write
 * the card is closed with `why`, the kept review cleared and the issue back at Publish, so a
 * publish call reviews the current commit. @param {AcceptPick} accept @param {string} why
 * @param {AcceptIo} io @param {Required<AcceptDeps>} d @returns {{ accepted: false, text: string }} */
function returnUnaccepted(accept, why, io, d) {
  const { label, nothing } = wordsOf(accept);
  const w = d.write(accept, why);
  io.send({ type: "tasks", tasks: w.list });
  if (w.error) return refuse(accept, io, `${label}: ${nothing}, ${why}. ${w.error}`); // prettier-ignore
  const text = `${label}: ${nothing}, ${why}. ${issueLabel(accept.issue)} is back at Publish for a new review.`; // prettier-ignore
  io.send({ type: "status", text });
  io.push(turn(`[Owner picked "${label}" on card ${accept.card} of ${issueLabel(accept.issue)}]\n\n${nothing[0]?.toUpperCase()}${nothing.slice(1)} because ${why}. Call the publish tool for ${issueLabel(accept.issue)} (it reviews the current commit and opens a new card if it still finds serious problems).`)); // prettier-ignore
  return { accepted: false, text };
}

/** The pick's words: its label and what a refusal says was not done. @param {AcceptPick} accept */
const wordsOf = (accept) => ({
  label: pickLabel(accept),
  nothing: `nothing was ${accept.decline ? "declined" : "accepted"}`,
});

/**
 * The owner picked "Merge as it is" (`accept` from applyTaskOp). On a match the "accepted"
 * receipt is posted, then the card answered and the issue back at Publish in one store write,
 * then the orchestrator is told to call publish. When the card no longer matches the pull request
 * the card is closed with why, the kept review cleared and the issue back at Publish
 * (returnUnaccepted). A pull request that cannot be read or a failed post keeps the card open with
 * the error as a status line. Synchronous (gh through spawnSync, as the review's receipt).
 * The card of a develop → main review (#189, `mainPr`): the same checks and receipt on that pull
 * request, read by number in the main checkout; "Do not merge" (`decline`) posts "declined" and
 * the issue goes to Ready, not published. `accepted`: the pick was posted and recorded.
 * @param {AcceptPick} accept @param {AcceptIo} io @param {AcceptDeps} [deps]
 * @returns {{ accepted: boolean, text: string }}
 */
export function acceptReview(accept, io, deps = {}) {
  /** @type {Required<AcceptDeps>} */
  const d = {
    gh: deps.gh ?? defaultGh,
    locate: deps.locate ?? ((issue, dir) => locateIssueTrees(issue, dir)),
    projectDir: deps.projectDir ?? PROJECT_DIR,
    write: deps.write ?? writeAcceptance,
    refusal: deps.refusal ?? acceptRefusal,
  };
  const { label, nothing } = wordsOf(accept);
  // The kept review is no longer the one the card shows: nothing to read, nothing accepted.
  if (accept.why) return returnUnaccepted(accept, accept.why, io, d);
  const pr = readPr(accept, d);
  if ("error" in pr) return refuse(accept, io, `${label}: ${nothing}, ${pr.error}. The card stays open.`); // prettier-ignore
  const why = mismatch(accept, pr);
  if (why) return returnUnaccepted(accept, why, io, d);
  // The board's own refusal of the return to Publish (the owner's pause, the sync hold, a rule)
  // comes before the post: nothing is posted that the board would not record.
  const held = d.refusal(accept);
  if (held) return refuse(accept, io, `${label}: ${nothing}. ${held} The card stays open.`); // prettier-ignore
  return postAndRecord(accept, pr, io, d);
}

/** The receipt posted on the pull request, then the pick recorded on the board and told. It keeps
 * the reviewer of the receipt it answers (#272: a Claude review stays named; none means Codex).
 * @param {AcceptPick} accept @param {{ pr: number, cwd: string, comments: unknown[] }} pr
 * @param {AcceptIo} io @param {Required<AcceptDeps>} d @returns {{ accepted: boolean, text: string }} */
function postAndRecord(accept, pr, io, d) {
  const { label } = wordsOf(accept);
  const what = accept.decline ? "decline" : "acceptance";
  const reviewer = newestReceiptOf(pr.comments, accept.head)?.reviewer;
  const body = formatReviewReceipt({ sha: accept.head, verdict: accept.decline ? "declined" : "accepted", counts: accept.counts, reviewer }); // prettier-ignore
  const r = d.gh(["pr", "comment", String(pr.pr), "--body-file", "-"], { cwd: pr.cwd, input: body }); // prettier-ignore
  if (r.code !== 0)
    return refuse(accept, io, `${label}: the ${what} could not be posted on pull request #${pr.pr} (gh exit ${r.code}${r.stderr.trim() ? `: ${r.stderr.trim().slice(0, 300)}` : ""}). The card stays open.`); // prettier-ignore
  const w = d.write(accept);
  io.send({ type: "tasks", tasks: w.list });
  if (w.error) return refuse(accept, io, `${label}: the ${what} is posted on pull request #${pr.pr}, but ${w.error}`); // prettier-ignore
  const said = toldOf(accept, pr.pr);
  io.send({ type: "status", text: said.text });
  io.push(turn(`[Owner picked "${label}" on card ${accept.card} of ${issueLabel(accept.issue)}]\n\n${said.turn}`)); // prettier-ignore
  return { accepted: true, text: said.text };
}

/** What the owner's status line and the orchestrator's turn say after the pick is recorded.
 * @param {AcceptPick} accept @param {number} pr @returns {{ text: string, turn: string }} */
function toldOf(accept, pr) {
  const short = accept.head.slice(0, 12);
  if (accept.decline)
    return {
      text: `Do not merge: the owner declined commit ${short} of the develop → main pull request #${pr}; ${issueLabel(accept.issue)} is at Ready, not published.`, // prettier-ignore
      turn: `The owner declined commit ${short} of the develop → main pull request #${pr}; ${issueLabel(accept.issue)} is at Ready, not published. Do not call publish and do not dispatch a fix; nothing merges that commit until the owner accepts it or develop gets a new commit.`, // prettier-ignore
    };
  const of = accept.mainPr ? ` of the develop → main pull request #${pr}` : "";
  return {
    text: `Merge as it is: the owner accepted the review's findings${of} on commit ${short}; ${issueLabel(accept.issue)} is back at Publish.`, // prettier-ignore
    turn: `The owner accepted the review's findings${of} on commit ${short}; call the publish tool for ${issueLabel(accept.issue)}.`, // prettier-ignore
  };
}
