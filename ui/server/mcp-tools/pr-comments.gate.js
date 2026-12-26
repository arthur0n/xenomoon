// The review-comments gate of an owner question (#165): every unresolved review comment of the
// issue's open pull requests, read from GitHub at question time, needs a saved row with both
// verdicts at the same PR head and the same body fingerprint. No open PR -> it passes, whatever
// the configured publish way (F16); a read error refuses.
import { readPrComments } from "./pr-comments.read.js";
import { issueArg, issueLabel } from "../../lib/issue-ref.js";

/** @typedef {import("../../lib/types.js").CommentsRecord} CommentsRecord */
/** @typedef {import("./pr-comments.read.js").PrComment} PrComment */

/** A saved row that counts for `c` read at `head`: same PR, comment and fingerprint, the PR saved
 * at that head, both verdicts, nothing incomplete. @param {CommentsRecord | null} saved
 * @param {PrComment} c @param {string} head */
function covered(saved, c, head) {
  const at = saved?.prs?.find((p) => p.pr === c.pr)?.head;
  if (!saved || typeof at !== "string" || at.toLowerCase() !== head.toLowerCase()) return false;
  return (saved.rows ?? []).some(
    (r) =>
      r.pr === c.pr &&
      r.commentId === c.commentId &&
      r.bodySha === c.bodySha &&
      Boolean(r.fresh) &&
      Boolean(r.codex) &&
      !r.incomplete,
  );
}

/**
 * May a question about `issue` go to the owner, as far as review comments go?
 * `read` and `locate` replace the GitHub read and its place lookup in tests.
 * @param {{ issue: string, projectDir: string, run: import("./publish-parts.io.js").Run,
 *   readComments: (issue: string) => CommentsRecord | null, read?: typeof readPrComments,
 *   locate?: typeof import("./pr-comments.read.js").locatePrs }} a
 * @returns {Promise<{ ok: true } | { ok: false, message: string }>} */
export async function commentsGate({
  issue,
  projectDir,
  run,
  readComments,
  read = readPrComments,
  locate,
}) {
  const got = await read({ issue, projectDir, run, ...(locate ? { locate } : {}) });
  if (!got.ok) return { ok: false, message: `question refused: ${got.message}` };
  const saved = got.prs.some((p) => p.comments.length > 0) ? readComments(issue) : null;
  const missing = got.prs.flatMap((p) => p.comments.filter((c) => !covered(saved, c, p.head)));
  if (missing.length === 0) return { ok: true };
  const prs = [...new Set(missing.map((c) => `#${c.pr}`))].join(", ");
  return {
    ok: false,
    message:
      `question refused: ${missing.length} unresolved review comment(s) on the open pull request(s) ` +
      `of ${issueLabel(issue)} (PR ${prs}) have no saved row with both verdicts at the current head. Call ` +
      `mcp__ui__pr_comments with {issue: ${issueArg(issue)}} first, paste its list, then ask.`,
  };
}
