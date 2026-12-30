import { issueLabel } from "./issue-ref.js";

/** The longest issue title, in characters, on one line: issuekit's check (issuekit-issue.js
 * titleError) and every title made for it (a weekly finding's, weekly-card.js) read it here. */
export const TITLE_MAX = 120;

/** A text that names its issue reads "#N: <text>" (#211), a repo key "x#N: <text>" (#265,
 * issueLabel): the one rule for a board question, an ASYNC TODO and a pending chat card. A text
 * that already starts with that label and ":" or a space is kept as it is; no issue (0, undefined,
 * "") leaves the text unchanged.
 * @param {number | string | undefined} issue @param {string} text @returns {string} */
export function issueTitle(issue, text) {
  if (!issue) return text;
  const label = issueLabel(issue);
  if (text.startsWith(label) && /^(?::|\s)/.test(text.slice(label.length))) return text;
  return `${label}: ${text}`;
}
