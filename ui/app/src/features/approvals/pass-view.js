// The owner pass card's command text (#173): shown word for word, never shortened or rewritten.
// Spaces and newlines stay as they are (the card draws it in a <pre>); every other character
// outside printable ASCII (a tab, a control character, a non-ASCII look-alike such as a Cyrillic
// "а") becomes a marked `\u{…}` escape, so nothing in the command can hide. Pure and DOM-free.

/** A piece of the command: plain text, or one character shown as its escape.
 * @typedef {{ text: string, escaped: boolean }} Piece */

/** @param {string} ch */
const plain = (ch) => ch === "\n" || (ch >= " " && ch <= "~");

/** The command in pieces, in order; joined back (escapes undone) it is the command.
 * @param {string} command @returns {Piece[]} */
export function commandPieces(command) {
  /** @type {Piece[]} */
  const out = [];
  let run = "";
  for (const ch of command) {
    if (plain(ch)) {
      run += ch;
      continue;
    }
    if (run) out.push({ text: run, escaped: false });
    run = "";
    out.push({ text: `\\u{${(ch.codePointAt(0) ?? 0).toString(16)}}`, escaped: true });
  }
  if (run) out.push({ text: run, escaped: false });
  return out;
}
