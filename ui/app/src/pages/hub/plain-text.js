// Agent text as the hub shows it on one line: the markdown marks an agent writes are dropped, the
// words kept. Display only; the caller keeps the original text (in `title`).

/** A leading heading mark: one to six "#" and a space (so "#311" stays). */
const HEADING = /^\s*#{1,6}\s+/;
/** A leading list marker: "-", "*" or "+", or a number with "." or ")", then a space. */
const LIST = /^\s*(?:[-*+]|\d+[.)])\s+/;
/** Bold, underline-bold and code marks. */
const MARKS = /\*\*|__|`/g;

/** @param {string} text @returns {string} */
export function plainText(text) {
  return text.replace(HEADING, "").replace(LIST, "").replace(MARKS, "");
}
