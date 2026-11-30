/** The shell tokenizer of the raw-issue-write matcher (#114) — moved out of consequential.issue.js
 * (line cap). NO IMPORTS: the PreToolUse hook loads consequential.issue.js on its own, and this is
 * its one sibling. */

/** How a word that runs the rest of the segment as the real command is skipped: its options
 * (every word starting with "-"; `value`: the options that take the NEXT word as their value),
 * a `--` that ends them, then `args` leading arguments (the duration of `timeout`). `stop`: an
 * option after which the wrapper runs nothing (`command -v gh` only looks gh up).
 * @typedef {{ value?: RegExp, args?: number, stop?: RegExp }} Wrapper */
/** THE table of command wrappers and shell reserved words followed by a command (`if`, `elif`,
 * `while`, `until` conditions are commands too). The ONE list `stripRunWords` reads.
 * @type {ReadonlyMap<string, Wrapper>} */
const WRAPPERS = new Map(
  /** @type {[string, Wrapper][]} */ ([
    ["rtk", {}],
    ["proxy", {}],
    ["command", { stop: /^-[vV]$/ }],
    ["nohup", {}],
    ["exec", { value: /^-a$/ }],
    ["env", { value: /^(?:-[uCS]|--(?:unset|chdir|split-string))$/ }],
    ["sudo", { value: /^-[ugCDpRrhT]$/ }],
    ["time", {}],
    ["timeout", { value: /^(?:-[sk]|--(?:signal|kill-after))$/, args: 1 }],
    ["nice", { value: /^(?:-n|--adjustment)$/ }],
    ["stdbuf", { value: /^(?:-[ioe]|--(?:input|output|error))$/ }],
    ["caffeinate", { value: /^-[tw]$/ }],
    ...["then", "do", "else", "elif", "if", "while", "until", "!", "{"].map(
      (w) => /** @type {[string, Wrapper]} */ ([w, {}]),
    ),
  ]),
);
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);

/** Shell-unquoted words of one segment, for the raw-issue-write matcher only (the splitters in
 * consequential.js are not quote-aware, and a quoted `;` must not start a new command). `drop`:
 * the next finished word is a redirection operand and is not a word of the command. `quoted`: the
 * word in progress has a quoted or escaped part (so it cannot be a file-descriptor prefix).
 * @typedef {{ s: string, i: number, segs: string[][], seg: string[], word: string | null, quoted: boolean, drop: boolean, heredocs: { delim: string, strip: boolean, seg: string[] }[] }} Lex */

/** @param {Lex} L */
function endWord(L) {
  if (L.word !== null && !L.drop) L.seg.push(L.word);
  else if (L.word !== null) L.drop = false;
  L.word = null;
  L.quoted = false;
}
/** At a redirection or heredoc operator: a redirection still waiting for its operand is FINISHED
 * first (the word in progress, if any, was its operand: `2>&1<<EOF` — the `1`), and the flag is
 * cleared. Then an unquoted word of only digits, or `{name}`, written right against it (`2>`,
 * `0<<EOF`, `{fd}</dev/null`) is its file descriptor, not a word of the command, and is dropped;
 * any other word in progress ends. @param {Lex} L */
function endWordBeforeRedirect(L) {
  if (L.drop) {
    L.word = null;
    L.quoted = false;
    L.drop = false;
  } else if (L.word !== null && !L.quoted && /^(?:\d+|\{[A-Za-z_]\w*\})$/.test(L.word)) {
    L.word = null;
    L.quoted = false;
  } else endWord(L);
}
/** @param {Lex} L */
function endSeg(L) {
  endWord(L);
  if (L.seg.length) L.segs.push(L.seg);
  L.seg = [];
  L.drop = false;
}
/** Read a quoted run starting at `L.i` (the quote itself). @param {Lex} L */
function readQuoted(L) {
  const q = L.s[L.i];
  let out = "";
  let i = L.i + 1;
  for (; i < L.s.length && L.s[i] !== q; i++) {
    if (q === '"' && L.s[i] === "\\" && /[\\"$`\n]/.test(L.s[i + 1] ?? "")) i++;
    out += L.s[i];
  }
  L.word = (L.word ?? "") + out;
  L.quoted = true;
  L.i = i;
}
/** `<<[-]DELIM` (a quoted delimiter too): remember it, its body starts at the next newline. The
 * delimiter is consumed here, so no operand is pending after it (fail closed: the next word is a
 * word of the command). @param {Lex} L */
function readHeredocOp(L) {
  endWordBeforeRedirect(L);
  L.drop = false;
  const m = /^<<(-?)\s*(?:'([^']*)'|"([^"]*)"|\\?([^\s;&|<>()]+))/.exec(L.s.slice(L.i));
  if (!m) {
    L.i += 1;
    return;
  }
  L.heredocs.push({ delim: m[2] ?? m[3] ?? m[4] ?? "", strip: m[1] === "-", seg: L.seg });
  L.i += m[0].length - 1;
}
/** At a newline: skip each pending heredoc body; a body fed to a shell is lexed as commands.
 * @param {Lex} L */
function skipHeredocBodies(L) {
  for (const h of L.heredocs) {
    const lines = [];
    let at = L.i + 1;
    while (at <= L.s.length) {
      const nl = L.s.indexOf("\n", at);
      const end = nl === -1 ? L.s.length : nl;
      const line = L.s.slice(at, end);
      at = end + 1;
      if ((h.strip ? line.replace(/^\t+/, "") : line) === h.delim) break;
      lines.push(line);
    }
    L.i = at - 1;
    if (SHELLS.has(baseName(stripRunWords(h.seg)[0] ?? "")))
      L.segs.push(...lexSegments(lines.join("\n")));
  }
  L.heredocs = [];
}
const SEPARATORS = new Set([";", "&", "|", "(", ")", "`"]);

const WORD_ENDS = new Set([" ", "\t"]);

/** The redirection operators (`<` / `>` / `&>` families; `<<` and `<<-` are heredocs, read
 * apart), longest first. */
const REDIRECT_RE = /^(?:<<<|<>|<&|<|&>>|&>|>>|>\||>&|>)/;

/** A redirection at `L.i`, wherever it stands in the command: its file-descriptor number (the
 * digits just before it), the operator and its operand (attached, or the next word) are not words
 * of the command. A `<<<` operand is data too.
 * @param {Lex} L */
function lexRedirect(L) {
  const op = REDIRECT_RE.exec(L.s.slice(L.i))?.[0] ?? L.s[L.i] ?? "";
  endWordBeforeRedirect(L);
  L.drop = true;
  L.i += op.length - 1;
}

/** `<<` / `<<-` start a heredoc; every other `<…`, `>…` and `&>…` is a redirection.
 * @param {Lex} L */
function lexAngle(L) {
  if (L.s.startsWith("<<", L.i) && !L.s.startsWith("<<<", L.i)) readHeredocOp(L);
  else lexRedirect(L);
}

/** A newline ends the segment; pending heredoc bodies follow it. @param {Lex} L */
function lexNewline(L) {
  endSeg(L);
  skipHeredocBodies(L);
}

/** A `#` that starts a word comments out the rest of the line. @param {Lex} L */
function lexComment(L) {
  const nl = L.s.indexOf("\n", L.i);
  L.i = (nl === -1 ? L.s.length : nl) - 1;
}

/** An unquoted backslash: the next character is literal; a backslash-newline joins lines.
 * @param {Lex} L @param {string} next */
function lexEscape(L, next) {
  if (next !== "\n") {
    L.word = (L.word ?? "") + next;
    L.quoted = true;
  }
  L.i += 1;
}

const QUOTES = new Set(["'", '"']);
const ANGLES = new Set(["<", ">"]);

/** One character of the lexer. @param {Lex} L @param {string} c */
function lexChar(L, c) {
  const next = L.s[L.i + 1] ?? "";
  if (QUOTES.has(c)) readQuoted(L);
  else if (c === "\\") lexEscape(L, next);
  else if (c === "\n") lexNewline(L);
  else if (ANGLES.has(c) || (c === "&" && next === ">")) lexAngle(L);
  else if (SEPARATORS.has(c) || (c === "$" && next === "(")) endSeg(L);
  else if (c === "#" && L.word === null) lexComment(L);
  else if (WORD_ENDS.has(c)) endWord(L);
  else L.word = (L.word ?? "") + c;
}

/** The command split into segments of unquoted words, redirections left out.
 * @param {string} s @returns {string[][]} */
export function lexSegments(s) {
  /** @type {Lex} */
  const L = { s, i: 0, segs: [], seg: [], word: null, quoted: false, drop: false, heredocs: [] };
  for (; L.i < s.length; L.i++) lexChar(L, s[L.i] ?? "");
  endSeg(L);
  return L.segs;
}

/** @param {string} w */
export const baseName = (w) => w.slice(w.lastIndexOf("/") + 1);

/** The index after one wrapper's options, `--` and leading arguments; -1 when an option says it
 * runs nothing. @param {string[]} words @param {number} from the word after the wrapper
 * @param {Wrapper} wrap */
function skipWrapper(words, from, wrap) {
  let i = from;
  for (let w = words[i] ?? ""; w.startsWith("-"); w = words[i] ?? "") {
    if (w === "--") return i + 1 + (wrap.args ?? 0);
    if (wrap.stop?.test(w)) return -1;
    i += wrap.value?.test(w) ? 2 : 1;
  }
  return i + (wrap.args ?? 0);
}

/** The words from the real executable on: drops `VAR=x` and every WRAPPERS word with its
 * options and arguments (`rtk proxy -- …`, `timeout 5 …`, `nice -n 5 …`, `then …`).
 * @param {string[]} words @returns {string[]} */
export function stripRunWords(words) {
  let i = 0;
  while (i < words.length) {
    const w = words[i] ?? "";
    const wrap = WRAPPERS.get(w);
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) i += 1;
    else if (!wrap) break;
    else i = skipWrapper(words, i + 1, wrap);
    if (i < 0) return [];
  }
  return words.slice(i);
}
