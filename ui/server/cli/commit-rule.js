// The one commit-message rule of every project (#161): a subject line, then a blank line and at
// most two body lines, and no Co-Authored-By line. Pure: both framework commit paths ask it before
// the gate and before git, so a refused message stages and commits nothing.

/** The most lines after the blank line that follows the subject. */
export const BODY_MAX = 2;

/**
 * Why `msg` breaks the commit rule, or "" when it follows it. Leading and trailing blank lines
 * are dropped first; blank lines inside the body count as lines.
 * @param {string} msg @returns {string}
 */
export function commitRuleWhy(msg) {
  const lines = msg
    .replace(/\r\n?/g, "\n")
    .replace(/^(?:[ \t]*\n)+/, "")
    .replace(/(?:\n[ \t]*)+$/, "")
    .split("\n");
  const tail = "Rewrite the message and commit again; nothing was staged or committed.";
  if (lines.some((l) => /^\s*co-authored-by\s*:/i.test(l)))
    return `the commit message has a Co-Authored-By line; the commit rule allows none. Remove it. ${tail}`;
  if (lines.length > 1 && (lines[1] ?? "").trim())
    return `line 2 of the commit message is not blank; the commit rule wants the subject line, then a blank line, then at most ${BODY_MAX} body lines. ${tail}`;
  const body = lines.length - 2;
  if (body > BODY_MAX)
    return `the commit message has ${body} lines after the blank line under the subject (blank lines count); the commit rule allows at most ${BODY_MAX}. Shorten the body. ${tail}`;
  return "";
}
