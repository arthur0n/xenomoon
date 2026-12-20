/** A text that names its issue reads "#N: <text>" (#211): the one rule for a board question, an
 * ASYNC TODO and a pending chat card. A text that already starts with "#N: " or "#N " for that
 * same issue is kept as it is; no issue (0, undefined) leaves the text unchanged.
 * @param {number | undefined} issue @param {string} text @returns {string} */
export function issueTitle(issue, text) {
  if (!issue) return text;
  if (new RegExp(`^#${issue}(?::|\\s)`).test(text)) return text;
  return `#${issue}: ${text}`;
}
