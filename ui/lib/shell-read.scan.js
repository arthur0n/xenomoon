/** The shell reader's scans (#128, split out of shell-read.js for #170): the ONE depth budget, the
 * heredoc delimiter word and body, and the substitution / arithmetic scan of the text. NO IMPORTS:
 * shell-read.js imports only this file, and the consequential hook's blind path loads the pair on
 * its own. */

/** The reader's ONE depth budget (#128): every recursive descent of the reader (a lexed text, a
 * `$(` closed, a payload or substitution body scanned) is one level. Past it the command is
 * unreadable: `ShellTooDeep` is thrown, `readShell` answers `unreadable`, never a partial read. */
export const READ_DEPTH = 200;
/** Thrown when a command nests past `READ_DEPTH`, or is written in a shape the reader does not
 * read (`reason`: a heredoc delimiter it cannot match as the shell does); `readShell` turns it into
 * `unreadable`, and the hooks refuse it by this name. */
export class ShellTooDeep extends Error {
  /** @param {string} [reason] */
  constructor(reason) {
    super(reason ?? `the command nests deeper than ${READ_DEPTH} levels, so it cannot be read`);
    this.name = "ShellTooDeep";
  }
}
let depthNow = 0;
/** Run one level of the reader under the depth budget.
 * @template T @param {() => T} fn @returns {T} */
export function nested(fn) {
  if (depthNow >= READ_DEPTH) throw new ShellTooDeep();
  depthNow++;
  try {
    return fn();
  } finally {
    depthNow--;
  }
}

/** One part of a heredoc delimiter word at `j`, after quote removal: a plain character; an
 * escaped one (`\x`); a backslash-newline, a line continuation that the shell removes and that
 * quotes nothing; or a quoted run (in double quotes a backslash-newline is removed, and a `\` before
 * `\`, `"`, `$` or a backtick). Probed bash 3.2.57 and zsh 5.9: `<<EO\⏎F` and `<<-EO\⏎F` end at
 * `EOF` with an expanding body, `<<"EO\⏎F"` at `EOF` with a literal one, `<<'EO\⏎F'` at no line.
 * An unquoted `$` or backtick is refused (the shell reads `<<$(echo EOF)` as one word, spaces
 * included, and matches it literally): `ShellTooDeep`, never a guess. `end`: its last index
 * (s.length when a quote never closes); `quoted`: it was quoted or escaped.
 * @param {string} s @param {number} j */
function delimPart(s, j) {
  const q = s[j] ?? "";
  if (q === "\\" && s[j + 1] === "\n") return { text: "", end: j + 1, quoted: false };
  if (q === "\\") return { text: s[j + 1] ?? "", end: j + 1, quoted: true };
  if (q === "$" || q === "`")
    throw new ShellTooDeep("a heredoc delimiter with $ or ` cannot be read");
  return q === "'" || q === '"' ? delimQuoted(s, j, q) : { text: q, end: j, quoted: false };
}
/** A quoted run of a heredoc delimiter word at `j`, opened by `q` (see `delimPart`).
 * @param {string} s @param {number} j @param {string} q */
function delimQuoted(s, j, q) {
  let text = "";
  let k = j + 1;
  for (; k < s.length && s[k] !== q; k++) {
    if (q === '"' && s[k] === "\\" && s[k + 1] === "\n") k++;
    else {
      if (q === '"' && s[k] === "\\" && /[\\"$`]/.test(s[k + 1] ?? "")) k++;
      text += s[k] ?? "";
    }
  }
  return { text, end: k, quoted: true };
}

/** The heredoc operator `<<[-]WORD` at `i` (#128): the ONE delimiter-word parser of the reader,
 * used by the lexer's body skip and by the substitution scan. The whole word is read and
 * dequoted (bash(1) "Here Documents": quote removal is performed on the word); any quoted or
 * escaped part (`'E'`, `"E"`, `\E`, `E''`, `E\OF`) makes the body literal (`expand` false).
 * `end`: the index after the word. Null: no word follows.
 * @param {string} s @param {number} i @returns {{ strip: boolean, delim: string, expand: boolean, end: number } | null} */
export function heredocOp(s, i) {
  let j = i + 2;
  const strip = s[j] === "-";
  if (strip) j++;
  while (s[j] === " " || s[j] === "\t") j++;
  const start = j;
  let delim = "";
  let quoted = false;
  for (; j < s.length && !/[\s;&|<>()]/.test(s[j] ?? ""); j++) {
    const p = delimPart(s, j);
    delim += p.text;
    quoted ||= p.quoted;
    j = p.end;
  }
  return j === start ? null : { strip, delim, expand: !quoted, end: Math.min(j, s.length) };
}

/** One heredoc body from `at` (the character after a newline) to its delimiter line, or to the
 * end: its lines and the index after the delimiter line. The ONE body scan of the reader.
 * @param {string} s @param {number} at @param {{ delim: string, strip: boolean }} h
 * @returns {{ lines: string[], at: number }} */
export function heredocBody(s, at, h) {
  const lines = [];
  while (at <= s.length) {
    const nl = s.indexOf("\n", at);
    const end = nl === -1 ? s.length : nl;
    const line = s.slice(at, end);
    at = end + 1;
    if ((h.strip ? line.replace(/^\t+/, "") : line) === h.delim) break;
    lines.push(line);
  }
  return { lines, at };
}

// A command substitution (`$(…)`, backticks) inside double quotes or inside the body of a heredoc
// with an UNQUOTED delimiter still runs (bash(1) "Here Documents": no quoting in the delimiter →
// the body undergoes command substitution). The lexer reads those as data, so their bodies are
// pulled out here and read as commands. Single quotes, a quoted delimiter (`<<'EOF'`, `<<"EOF"`,
// `<<\EOF`) and a comment stay data.

/** The last index of a `$( … )` or backtick substitution starting at `i`, or -1 when none starts
 * there. Quote-aware, so its own quotes do not end an outer double-quoted run.
 * @param {string} s @param {number} i @returns {number} */
export function substitutionEnd(s, i) {
  if (s[i] === "$" && s[i + 1] === "(") return closeParen(s, i + 2);
  if (s[i] !== "`") return -1;
  let end = i + 1;
  while (end < s.length && s[end] !== "`") end += s[end] === "\\" ? 2 : 1;
  return end;
}

/** Index of the `)` closing a `$(` whose body starts at `from`, quote-aware; s.length if none. An
 * escape, single quotes and a `#` comment are skipped as `skipData` skips them (#128: a `)` in a
 * comment closes nothing). One level of the reader's depth budget.
 * @param {string} s @param {number} from @returns {number} */
function closeParen(s, from) {
  return nested(() => {
    let depth = 1;
    for (let i = from; i < s.length; i++) {
      const c = s[i];
      const skip = skipData(s, i);
      if (skip !== -1) i = skip;
      else if (c === '"') i = scanExpanding(s, i + 1, true, []);
      else if (c === "(") depth++;
      else if (c === ")" && --depth === 0) return i;
    }
    return s.length;
  });
}

/** Arithmetic (#128 round 2): `$(( … ))`, `$[ … ]` and the `(( … ))` command hold no heredoc, a
 * `<<` in them is a shift. Probed bash 3.2.57 and zsh 5.9: `$((1 << $n))`, `((x = 1 << n))`,
 * `for ((i=1<<1; …))`, `let "y = 1 << n"` and `$[1 << 3]` shift; unquoted `let y=1<<3` reads a
 * heredoc (so `let` is read as any command); `$( (` with a space is a subshell; a `((` or `$((`
 * whose first `)` at its level is not followed by `)` is a nested subshell, not arithmetic
 * (`((cat)<<X` reads a heredoc, `$((echo hi) )` runs echo), and the reader agrees. Every shift is
 * written `≪` (a word character to the reader) before any pass reads the text, so the lexer and
 * the substitution scan agree; the substitutions in the arithmetic are read as before
 * (`$((1 << $(git push)))` reports the push). Arithmetic is found by lexical context (#128
 * round 3): single quotes and comments are skipped (`skipData`), and in double quotes only a
 * `$((` or `$[` opens one (`"((cat <<X) )"` is literal text in both shells). A `$( )` or backtick
 * substitution inside double quotes is its own context (#170): quotes in it start fresh, and the
 * outer double quotes resume after it closes.
 * @param {string} s @returns {string} */
export function maskShifts(s) {
  if (!s.includes("<<")) return s;
  /** @type {Set<number>} */
  const shifts = new Set();
  maskCode(s, 0, s.length, shifts);
  return s.replace(/<</g, (m, /** @type {number} */ at) => (shifts.has(at) ? "≪" : m));
}
/** Collect the shifts of unquoted text from `from` to `to`. One level of the depth budget.
 * @param {string} s @param {number} from @param {number} to @param {Set<number>} shifts */
function maskCode(s, from, to, shifts) {
  nested(() => {
    for (let i = from; i < to; i++) {
      const skip = skipData(s, i);
      if (skip !== -1) i = skip;
      else if (s[i] === '"') i = maskQuoted(s, i + 1, to, shifts);
      else for (const k of arithAt(s, i)) shifts.add(k);
    }
  });
}
/** Collect the shifts of a double-quoted run from `from`: only a `$((` or `$[` opens arithmetic,
 * and a `$( )` or backtick body is read as unquoted text. Returns the index of the closing `"`
 * (or `to`). @param {string} s @param {number} from @param {number} to @param {Set<number>} shifts */
function maskQuoted(s, from, to, shifts) {
  for (let i = from; i < to; i++) {
    const c = s[i];
    if (c === "\\") i++;
    else if (c === '"') return i;
    else if (c === "$" || c === "`") {
      for (const k of arithAt(s, i)) shifts.add(k);
      const end = substitutionEnd(s, i);
      if (end === -1) continue;
      maskCode(s, i + (c === "`" ? 1 : 2), Math.min(end, to), shifts);
      i = end;
    }
  }
  return to;
}
/** The shifts of the arithmetic that starts at `i` (none when none does). A bare `((` that is no
 * arithmetic and holds a `<<` is refused: bash 3.2.57 runs the lines of `((cat <<X⏎echo RAN⏎X⏎) )`
 * as commands, zsh 5.9 reads them as the heredoc; `$((` and `((cat)<<X` agree in both.
 * @param {string} s @param {number} i @returns {number[]} */
function arithAt(s, i) {
  const from = s.startsWith("$((", i) ? i + 3 : /^(?:\$\[|\(\()/.test(s.slice(i, i + 2)) ? i + 2 : -1; // prettier-ignore
  const got = from === -1 ? [] : arithShifts(s, from, s[i + 1] === "[" ? "]" : "))");
  if (got === null && s[i] === "(" && s[i - 1] !== "$")
    throw new ShellTooDeep(
      "a `((` that is no arithmetic holds a `<<`, which bash and zsh read apart",
    );
  return got ?? [];
}
/** The shifts of one arithmetic whose text starts at `from` and ends at `close` (`]` or `))`), at
 * its own level (a substitution in it is skipped); none when it does not close so. A nested
 * `$((` is read as parentheses, its shifts included. Null: it does not close so, and holds one.
 * @param {string} s @param {number} from @param {string} close @returns {number[] | null} */
function arithShifts(s, from, close) {
  const open = close === "]" ? "[" : "(";
  /** @type {number[]} */
  const shifts = [];
  for (let k = from, depth = 0; k < s.length; k++) {
    const skip = skipData(s, k);
    const sub = s.startsWith("$((", k) ? -1 : substitutionEnd(s, k);
    if (skip !== -1) k = skip;
    else if (s[k] === '"') k = scanExpanding(s, k + 1, true, []);
    else if (sub !== -1) k = sub;
    else if (s.startsWith("<<", k)) shifts.push(k++);
    else if (s[k] === open) depth++;
    else if (s[k] === close[0] && depth-- === 0) return s.startsWith(close, k) ? shifts : shifts.length ? null : []; // prettier-ignore
  }
  return [];
}

/** Collect the substitution bodies of an expanding run from `from`: up to the closing `"` when
 * `dq`, else to the end (a heredoc body). Returns the index of the closing `"` (or s.length).
 * @param {string} s @param {number} from @param {boolean} dq @param {string[]} out @returns {number} */
function scanExpanding(s, from, dq, out) {
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") i++;
    else if (dq && c === '"') return i;
    else if (c === "$" && s[i + 1] === "(") {
      const end = closeParen(s, i + 2);
      out.push(s.slice(i + 2, end));
      i = end;
    } else if (c === "`") {
      const end = substitutionEnd(s, i);
      out.push(s.slice(i + 1, end));
      i = end;
    }
  }
  return s.length;
}

/** The heredoc bodies pending at the newline `nl`: expanding ones are scanned into `out`.
 * Returns the index of the last newline consumed. @param {string} s @param {number} nl
 * @param {{ delim: string, strip: boolean, expand: boolean }[]} docs @param {string[]} out */
function heredocBodies(s, nl, docs, out) {
  let at = nl + 1;
  for (const h of docs) {
    const b = heredocBody(s, at, h);
    at = b.at;
    if (h.expand) scanExpanding(b.lines.join("\n"), 0, false, out);
  }
  return at - 1;
}

/** The last index of a part at `i` that is never expanded (an escape, single quotes, a comment,
 * `<<<`), or -1. @param {string} s @param {number} i @returns {number} */
function skipData(s, i) {
  const c = s[i];
  if (c === "\\") return i + 1;
  if (c === "'") return s.indexOf("'", i + 1) === -1 ? s.length : s.indexOf("'", i + 1);
  if (c === "#" && (i === 0 || /[\s;&|()]/.test(s[i - 1] ?? ""))) {
    const nl = s.indexOf("\n", i);
    return (nl === -1 ? s.length : nl) - 1;
  }
  return s.startsWith("<<<", i) ? i + 2 : -1;
}

/** Substitution bodies that run from double quotes and expanding heredoc bodies; the text of
 * each `#` comment goes to `comments` when given.
 * @param {string} s @param {string[]} [comments] @returns {string[]} */
export function quotedSubstitutions(s, comments) {
  /** @type {string[]} */
  const out = [];
  /** @type {{ delim: string, strip: boolean, expand: boolean }[]} */
  let docs = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const skip = skipData(s, i);
    const h = skip === -1 && s.startsWith("<<", i) ? heredocOp(s, i) : null;
    if (skip !== -1) {
      if (c === "#") comments?.push(s.slice(i + 1, skip + 1));
      i = skip;
    } else if (c === '"') i = scanExpanding(s, i + 1, true, out);
    else if (h) {
      docs.push(h);
      i = h.end - 1;
    } else if (c === "\n" && docs.length) {
      i = heredocBodies(s, i, docs, out);
      docs = [];
    }
  }
  return out;
}
