/** Shell lexer for the commit-message reader (#5): splits a command at top-level separators into
 * words, keeps quoting decoded, marks expansions, subshell groups and redirections. Pure. */

/** `quoted`: some character of the word came from quotes or a backslash escape.
 * @typedef {{ text: string, expand: boolean, unclosed: boolean, quoted?: boolean, redir?: boolean, dup?: boolean }} Word */
/** `groups`: the ids of the subshells / substitutions open around the segment, outermost first;
 * `sep`: the separator that ended it (`&&`, `||`, `;`, `|`, `&`, newline), "" at a parenthesis or the end.
 * @typedef {{ words: Word[], grouped: boolean, groups: number[], sep: string }} Seg */
/** @typedef {{ s: string, i: number, depth: number, segs: Seg[], seg: Word[], grouped: boolean, word: Word | null, stack: number[], next: number }} Lex */

/** @param {Lex} L @returns {Word} */
function cur(L) {
  L.word ??= { text: "", expand: false, unclosed: false };
  return L.word;
}
/** @param {Lex} L */
function endWord(L) {
  if (L.word) L.seg.push(L.word);
  L.word = null;
}
/** A separator right after a `)` belongs to the group's last segment. @param {Lex} L @param {string} [sep] */
function endSeg(L, sep = "") {
  endWord(L);
  const last = L.segs.at(-1);
  if (L.seg.length)
    L.segs.push({ words: L.seg, grouped: L.grouped || L.depth > 0, groups: [...L.stack], sep });
  else if (sep && last?.sep === ")") last.sep = sep;
  L.seg = [];
  L.grouped = L.depth > 0;
}
/** Single quotes: every character literal up to the next `'`. @param {Lex} L */
function readSingle(L) {
  const w = cur(L);
  w.quoted = true;
  const end = L.s.indexOf("'", L.i + 1);
  if (end === -1) w.unclosed = true;
  w.text += L.s.slice(L.i + 1, end === -1 ? L.s.length : end);
  L.i = end === -1 ? L.s.length : end + 1;
}
const DQ_ESCAPES = new Set(["$", "`", '"', "\\", "\n"]);
/** Double quotes: a backslash escapes only `$`, backtick, `"`, `\` and newline (dropped);
 * an unescaped `$` or backtick is an expansion. @param {Lex} L */
function readDouble(L) {
  const w = cur(L);
  w.quoted = true;
  let i = L.i + 1;
  for (; i < L.s.length && L.s[i] !== '"'; i++) {
    const c = L.s[i] ?? "";
    const next = L.s[i + 1] ?? "";
    if (c === "\\" && DQ_ESCAPES.has(next)) {
      if (next !== "\n") w.text += next;
      i++;
    } else {
      if (c === "$" || c === "`") w.expand = true;
      w.text += c;
    }
  }
  if (i >= L.s.length) w.unclosed = true;
  L.i = i + 1;
}
/** Unquoted backslash: the next character is literal; backslash-newline joins lines.
 * @param {Lex} L */
function readEscape(L) {
  const next = L.s[L.i + 1] ?? "";
  if (next !== "\n") {
    const w = cur(L);
    w.quoted = true;
    w.text += next;
  }
  L.i += 2;
}
/** A `&` at `L.i` that belongs to a redirection (`&>`, `&>>`), not a background separator.
 * `>&` / `<&` are consumed whole by readRedir; an escaped `\>` before `&` is literal text, so
 * that `&` separates. @param {Lex} L */
function redirectAmp(L) {
  const prev = L.s[L.i - 1] ?? "";
  if ((prev === ">" || prev === "<") && L.s[L.i - 2] !== "\\") return true;
  return L.s[L.i + 1] === ">";
}
/** A top-level separator at `L.i`: its length, or 0. A lone `&` (background) separates unless
 * it is part of a redirection; `|&` splits as `|` then `&`. @param {Lex} L */
function separatorAt(L) {
  const two = L.s.slice(L.i, L.i + 2);
  if (two === "&&" || two === "||") return 2;
  if (L.s[L.i] === "&") return redirectAmp(L) ? 0 : 1;
  return [";", "|", "\n"].includes(L.s[L.i] ?? "") ? 1 : 0;
}
const REDIR_OP = /^(<<<|<<-|<<|<>|<&|>&|>>|>\||<|>)/;
/** An unquoted `<` or `>` at `L.i`: one redirection word holding its fd prefix (`2`, `&`; only
 * when wholly unquoted and unescaped, as in bash: `'2'>&1` is the word `2` then `>&1`), the
 * operator and, for `>&N` / `<&N` / `>&-`, the target fd (`dup`). Its file operand, if any, is
 * the next word. @param {Lex} L */
function readRedir(L) {
  const w = L.word;
  const prefix = w && /^(\d+|&)$/.test(w.text) && !w.expand && !w.quoted ? w.text : "";
  if (prefix) L.word = null;
  else endWord(L);
  const op = REDIR_OP.exec(L.s.slice(L.i))?.[1] ?? L.s[L.i] ?? "";
  L.i += op.length;
  const fd = op.endsWith("&") ? (/^(\d+-?|-)(?![^\s;&|()<>])/.exec(L.s.slice(L.i))?.[1] ?? "") : "";
  L.i += fd.length;
  L.seg.push({ text: prefix + op + fd, expand: false, unclosed: false, redir: true, dup: !!fd });
}
/** An unquoted `(` or `)`: a subshell or command-substitution boundary. Everything inside is a
 * grouped segment. @param {Lex} L @param {string} c */
function readParen(L, c) {
  endSeg(L, c);
  L.depth = Math.max(0, L.depth + (c === "(" ? 1 : -1));
  if (c === "(") L.stack.push(++L.next);
  else L.stack.pop();
  L.grouped = L.depth > 0;
  L.i++;
}
/** One step of the lexer. @param {Lex} L */
function step(L) {
  const c = L.s[L.i] ?? "";
  const sep = separatorAt(L);
  if (c === "'") readSingle(L);
  else if (c === '"') readDouble(L);
  else if (c === "\\") readEscape(L);
  else if (c === "<" || c === ">") readRedir(L);
  else if (c === "(" || c === ")") readParen(L, c);
  else if (sep) {
    endSeg(L, L.s.slice(L.i, L.i + sep));
    L.i += sep;
  } else if (c === " " || c === "\t") {
    endWord(L);
    L.i++;
  } else {
    const w = cur(L);
    if (c === "$" || c === "`") w.expand = true;
    w.text += c;
    L.i++;
  }
}
/** The command split at top-level `;`, `&&`, `||`, `|`, `|&`, `&`, newline and parentheses into
 * words. @param {string} s @returns {Seg[]} */
export function lexCommands(s) {
  /** @type {Lex} */
  const L = {
    s,
    i: 0,
    depth: 0,
    segs: [],
    seg: [],
    grouped: false,
    word: null,
    stack: [],
    next: 0,
  };
  while (L.i < s.length) step(L);
  endSeg(L);
  return L.segs;
}

/** Output redirections dropped with their literal file operand: `>`, `>>`, `N>`, `N>>`, `&>`,
 * `&>>`. Plain output fd duplications (`2>&1`, `>&2`) are dropped alone. */
const FILE_REDIR = /^(\d*>>?|&>>?)$/;
const DUP_REDIR = /^\d?>&\d$/;
/** The words with their redirections removed, or why one cannot be read (an input, heredoc,
 * here-string, fd close, `>&file`, or an operand with an expansion or none).
 * @param {Word[]} words @returns {{ words: Word[], why: string | null }} */
export function dropRedirections(words) {
  /** @type {Word[]} */
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w) continue;
    if (!w.redir) {
      out.push(w);
      continue;
    }
    if (w.dup && DUP_REDIR.test(w.text)) continue;
    const file = words[i + 1];
    if (w.dup || !FILE_REDIR.test(w.text) || !file || file.redir || file.expand || file.unclosed)
      return { words: out, why: `redirection ${w.text} cannot be read` };
    i++;
  }
  return { words: out, why: null };
}
