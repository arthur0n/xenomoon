/** The one shell reader (#138): a command split into segments of shell-unquoted words, as the
 * shell would run them. It opens `$(…)`, backticks, heredocs fed to a shell that reads stdin, and
 * the string of `sh|bash|zsh|dash -c` and `eval`. `readShell` adds what the consequential
 * matchers need beyond the segments (substitutions that still run, quoted-delimiter heredoc
 * scripts, comments, literal dollars, the bare shape): nothing outside this file reads the
 * command text. `lexCommands` gives the same pass as commands whose words keep their provenance
 * (#140's reader, absorbed: expansion, unclosed quote, redirection), with their separators and
 * child shells; shell-read.cmd.js reads those (the folder, the commit count, redirections) for the
 * identity hook and issuekit commit. NO IMPORTS: the PreToolUse hook loads consequential.issue.js
 * on its own, and this is its one sibling. */

/** One command's words as the shell runs them: wrappers included, redirections left out.
 * @typedef {string[]} Seg */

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

/** One word as the shell wrote it (#138 with #140's provenance): `text` its shell-unquoted text;
 * `expand` an unquoted or double-quoted `$` or a substitution is in it; `unclosed` a quote of it
 * never closes; `quoted` some character came from quotes or a backslash escape; `redir` it is a
 * redirection operator (its fd prefix and, for `>&N` / `<&N`, the target fd included: `dup`);
 * `operand` it is a redirection's file operand or a heredoc delimiter. An unquoted `$( … )` or
 * backtick substitution is part of the word it is written in (`expand` set; a backtick one written
 * as the `$( … )` it equals, so a `$` shows it); its commands are commands of their own, in a child
 * shell (`via` "subst"), and `subst` says the word has one. `held`: a substitution inside double
 * quotes, kept as text only (its commands are not commands of the read; `readShell` → `subst`).
 * @typedef {{ text: string, expand: boolean, unclosed: boolean, quoted?: boolean, redir?: boolean, dup?: boolean, operand?: boolean, subst?: boolean, held?: boolean }} Word */
/** Where a command came from: "" written in the text; "c" the string of a shell's `-c`; "eval"
 * the words of `eval`; "stdin" a heredoc body fed to a shell; "subst" a `$( … )` or backtick
 * substitution written unquoted in a word (it comes right before the command it is a word of).
 * @typedef {"" | "c" | "eval" | "stdin" | "subst"} Via */
/** One command of the read, from ONE lexer pass: `argv` its words without redirections or operands
 * (the Seg every matcher takes); `words` every word with its provenance;
 * `sep` the separator that ended it (`&&`, `||`, `;`, `|`, `&`, newline, `(` / `)` at a child shell
 * boundary, "" at the end; a separator right after a `)` belongs to the group's last command);
 * `before` the `sep` of the command before it at the same level; `scope` (see `scopeOf`); `groups`
 * the child shells open around it, outermost first; `grouped` it runs in a child shell.
 * @typedef {{ argv: Seg, words: Word[], sep: string, before: string, scope: string, groups: number[], grouped: boolean, via: Via }} Cmd */

/** The lexer's state. `word`: the word in progress. `drop`: the next finished word is a
 * redirection operand. `scopes`: the shell scope of each open `(` (`base` when none). `subst`: the
 * commands of the substitutions written in the command in progress. `payloads`: the shell code this
 * text hands on (a `-c` string, `eval` words, a heredoc body fed to a shell), in order. `last`:
 * the last command of this level.
 * @typedef {{ s: string, i: number, cmds: Cmd[], words: Word[], word: Word | null, drop: boolean, heredocs: { delim: string, strip: boolean, words: Word[], scope: string }[], base: string, scopes: string[], subst: Cmd[], payloads: string[], last: Cmd | null }} Lex */

/** The shell scope of every segment the reader made (#138): "" for the command's own shell, a
 * fresh id under its parent's for each child shell (`( … )`, `$( … )`, backticks, `sh -c`, a
 * heredoc fed to a shell). A `cd` in a child scope does not move the folder of its parent.
 * @type {WeakMap<Seg, string>} */
const SCOPES = new WeakMap();
let lastScope = 0;
/** A new child scope under `parent`. @param {string} parent */
const childScope = (parent) => `${parent}/${++lastScope}`;
/** The scope a segment runs in: "" its command's own shell, `<parent>/<id>` a child shell.
 * @param {Seg} seg @returns {string} */
export const scopeOf = (seg) => SCOPES.get(seg) ?? "";
/** @param {Lex} L */
const scopeNow = (L) => L.scopes.at(-1) ?? L.base;
/** The words of a command that the shell runs: no redirection or operand.
 * @param {Word[]} words @returns {Seg} */
const argvOf = (words) => words.filter((w) => !w.redir && !w.operand).map((w) => w.text);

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
function nested(fn) {
  if (depthNow >= READ_DEPTH) throw new ShellTooDeep();
  depthNow++;
  try {
    return fn();
  } finally {
    depthNow--;
  }
}

/** The word in progress, started when none is. @param {Lex} L @returns {Word} */
function cur(L) {
  L.word ??= { text: "", expand: false, unclosed: false };
  return L.word;
}
/** @param {Lex} L */
function endWord(L) {
  if (L.word) {
    if (L.drop) L.word.operand = true;
    L.drop = false;
    L.words.push(L.word);
  }
  L.word = null;
}
/** At a redirection or heredoc operator: a redirection still waiting for its operand is FINISHED
 * first (the word in progress, if any, was its operand), and the flag is cleared. Then an unquoted
 * word of only digits, or `{name}`, written right against it (`2>`, `0<<EOF`, `{fd}</dev/null`) is
 * its file descriptor, returned as the operator's prefix; any other word in progress ends.
 * @param {Lex} L @returns {string} */
function endWordBeforeRedirect(L) {
  const w = L.word;
  if (L.drop) endWord(L);
  else if (w && !w.quoted && !w.expand && /^(?:\d+|\{[A-Za-z_]\w*\})$/.test(w.text)) {
    L.word = null;
    return w.text;
  } else endWord(L);
  L.drop = false;
  return "";
}
/** A finished command, ended by `sep`; the commands of its substitutions come right before it
 * (they run first), the command string it hands to a shell (`-c`) or to `eval` is read as commands
 * too, added after it. An empty one only moves a separator written right
 * after a `)` onto the group's last command. @param {Lex} L @param {string} [sep] */
function endSeg(L, sep = "") {
  endWord(L);
  const here = scopeNow(L);
  if (L.words.length) {
    const argv = argvOf(L.words);
    const groups = here.split("/").filter(Boolean).map(Number);
    /** @type {Cmd} */
    const cmd = { argv, words: L.words, sep, before: L.last?.sep ?? "", scope: here, groups, grouped: here !== "", via: "" }; // prettier-ignore
    L.cmds.push(...L.subst, cmd);
    L.last = cmd;
    SCOPES.set(argv, here);
    const inner = innerCommand(argv);
    if (inner !== null) {
      L.payloads.push(inner.cmd);
      // `eval` runs in this shell; a shell's `-c` string in a child shell.
      const sub = lex(inner.cmd, inner.child ? childScope(here) : here).cmds;
      L.cmds.push(...withVia(sub, inner.child ? "c" : "eval"));
    }
  } else if (sep && L.last?.sep === ")") L.last.sep = sep;
  L.subst = [];
  L.words = [];
  L.drop = false;
}
/** The commands of a payload, marked with where they came from (a deeper payload keeps its own).
 * @param {Cmd[]} cmds @param {Via} via */
const withVia = (cmds, via) => cmds.map((c) => (c.via ? c : { ...c, via }));
/** Read a quoted run starting at `L.i` (the quote itself). Inside double quotes a `$( … )` or a
 * backtick substitution is kept whole, its own quotes included: a `"` in it does not end the run
 * (`"$(printf "%s" "a; b")"` is one word); it and an unescaped `$` mark the word `expand`.
 * @param {Lex} L */
function readQuoted(L) {
  const q = L.s[L.i];
  const w = cur(L);
  let i = L.i + 1;
  for (; i < L.s.length && L.s[i] !== q; i++) {
    const end = q === '"' ? substitutionEnd(L.s, i) : -1;
    const c = L.s[i] ?? "";
    if (end !== -1) {
      w.text += L.s.slice(i, end + 1);
      w.expand = true;
      w.held = true;
      i = end;
      continue;
    }
    if (q === '"' && c === "\\" && /[\\"$`\n]/.test(L.s[i + 1] ?? "")) i++;
    else if (q === '"' && c === "$") w.expand = true;
    w.text += L.s[i] ?? "";
  }
  if (i >= L.s.length) w.unclosed = true;
  w.quoted = true;
  L.i = i;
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
function heredocOp(s, i) {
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
function heredocBody(s, at, h) {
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

/** `<<[-]DELIM` (a quoted delimiter too): remember it, its body starts at the next newline. The
 * operator is a redirection word and the delimiter its operand, so no operand is pending after it
 * (fail closed: the next word is a word of the command). @param {Lex} L */
function readHeredocOp(L) {
  const prefix = endWordBeforeRedirect(L);
  const h = heredocOp(L.s, L.i);
  L.words.push({ text: `${prefix}<<${h?.strip ? "-" : ""}`, expand: false, unclosed: false, redir: true }); // prettier-ignore
  if (!h) {
    L.i += 1;
    return;
  }
  L.words.push({ text: h.delim, expand: false, unclosed: false, quoted: !h.expand, operand: true }); // prettier-ignore
  L.heredocs.push({ delim: h.delim, strip: h.strip, words: L.words, scope: scopeNow(L) });
  L.i = h.end - 1;
}
/** At a newline: skip each pending heredoc body; a body fed to a shell that reads its commands
 * from stdin is lexed as commands.
 * @param {Lex} L */
function skipHeredocBodies(L) {
  for (const h of L.heredocs) {
    const { lines, at } = heredocBody(L.s, L.i + 1, h);
    L.i = at - 1;
    if (shellRead(argvOf(h.words))?.from !== "stdin") continue;
    L.payloads.push(lines.join("\n"));
    L.cmds.push(...withVia(lex(lines.join("\n"), childScope(h.scope)).cmds, "stdin"));
  }
  L.heredocs = [];
}
const SEPARATORS = new Set([";", "&", "|", "(", ")"]);

const WORD_ENDS = new Set([" ", "\t"]);

/** The redirection operators (`<` / `>` / `&>` families; `<<` and `<<-` are heredocs, read
 * apart), longest first. */
const REDIRECT_RE = /^(?:<<<|<>|<&|<|&>>|&>|>>|>\||>&|>)/;

/** A redirection at `L.i`, wherever it stands in the command: one redirection word holding its
 * file-descriptor prefix (the digits just before it), the operator and, for `>&N` / `<&N` /
 * `>&-`, the target fd (`dup`, no operand). Any other operator's operand (attached, or the next
 * word) is marked `operand`; a `<<<` operand is data too. None of them is a word of the command.
 * @param {Lex} L */
function lexRedirect(L) {
  const op = REDIRECT_RE.exec(L.s.slice(L.i))?.[0] ?? L.s[L.i] ?? "";
  const prefix = endWordBeforeRedirect(L);
  const rest = L.s.slice(L.i + op.length);
  const fd = op.endsWith("&") ? (/^(\d+-?|-)(?![^\s;&|()<>])/.exec(rest)?.[1] ?? "") : "";
  L.words.push({ text: prefix + op + fd, expand: false, unclosed: false, redir: true, dup: !!fd }); // prettier-ignore
  L.drop = !fd;
  L.i += op.length + fd.length - 1;
}

/** `<<` / `<<-` start a heredoc; every other `<…`, `>…` and `&>…` is a redirection.
 * @param {Lex} L */
function lexAngle(L) {
  if (L.s.startsWith("<<", L.i) && !L.s.startsWith("<<<", L.i)) readHeredocOp(L);
  else lexRedirect(L);
}

/** A newline ends the segment; pending heredoc bodies follow it. @param {Lex} L */
function lexNewline(L) {
  endSeg(L, "\n");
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
    const w = cur(L);
    w.text += next;
    w.quoted = true;
  }
  L.i += 1;
}

const QUOTES = new Set(["'", '"']);
const ANGLES = new Set(["<", ">"]);

/** An unquoted `$( … )` or backtick substitution: its text is part of the word in progress
 * (marked `expand`, `unclosed` when it never closes), so the command around it stays whole and a
 * folder, remote or value read from that word is unknown. Its commands are read in a child shell
 * and come right before the command (`via` "subst"). @param {Lex} L */
function lexSubst(L) {
  const end = substitutionEnd(L.s, L.i);
  const open = L.s[L.i] === "$" ? 2 : 1;
  const w = cur(L);
  const body = L.s.slice(L.i + open, end);
  w.text += `$(${body}${end < L.s.length ? ")" : ""}`;
  w.expand = true;
  w.subst = true;
  if (end >= L.s.length) w.unclosed = true;
  const inner = lex(body, childScope(scopeNow(L)));
  L.subst.push(...withVia(inner.cmds, "subst"));
  L.payloads.push(...inner.payloads);
  L.i = end;
}

/** A separator ends the segment; `(` opens a child shell, `)` closes it. `&&` and `||` are read
 * whole. @param {Lex} L @param {string} c */
function lexSeparator(L, c) {
  const two = L.s.slice(L.i, L.i + 2);
  const sep = two === "&&" || two === "||" ? two : c;
  endSeg(L, sep);
  L.i += sep.length - 1;
  if (c === "(") L.scopes.push(childScope(scopeNow(L)));
  else if (c === ")") L.scopes.pop();
}

/** One character of the lexer. @param {Lex} L @param {string} c */
function lexChar(L, c) {
  const next = L.s[L.i + 1] ?? "";
  if (QUOTES.has(c)) readQuoted(L);
  else if (c === "\\") lexEscape(L, next);
  else if (c === "\n") lexNewline(L);
  else if (ANGLES.has(c) || (c === "&" && next === ">")) lexAngle(L);
  else if (SEPARATORS.has(c)) lexSeparator(L, c);
  else if (c === "#" && L.word === null) lexComment(L);
  else if (WORD_ENDS.has(c)) endWord(L);
  else lexWordChar(L, c, next);
}

/** A character of a word; a `$(` or a backtick opens a substitution.
 * @param {Lex} L @param {string} c @param {string} next */
function lexWordChar(L, c, next) {
  if (c === "`" || (c === "$" && next === "(")) {
    lexSubst(L);
    return;
  }
  const w = cur(L);
  if (c === "$") w.expand = true;
  w.text += c;
}

/** `s` lexed in the shell scope `base`: its commands, their segments and the shell code it hands
 * on. One level of the reader's depth budget.
 * @param {string} s @param {string} base @returns {{ cmds: Cmd[], segs: Seg[], payloads: string[] }} */
function lex(s, base) {
  return nested(() => {
    /** @type {Lex} */
    const L = {
      ...{ s: maskShifts(s), i: 0, cmds: [], words: [], word: null, drop: false, heredocs: [] },
      ...{ base, scopes: [], subst: [], payloads: [], last: null },
    };
    for (; L.i < s.length; L.i++) lexChar(L, s[L.i] ?? "");
    endSeg(L);
    return { cmds: L.cmds, segs: L.cmds.map((c) => c.argv).filter((a) => a.length), payloads: L.payloads }; // prettier-ignore
  });
}

/** The command split into segments of unquoted words, redirections left out. Throws
 * `ShellTooDeep` past the depth budget, as `lexCommands` does.
 * @param {string} s @returns {Seg[]} */
export function lexSegments(s) {
  return lex(s, "").segs;
}

/** The command read into commands with every word's provenance, the separators and the child
 * shells around each (the identity hook and `folderAt` read these). The commands of a `-c`
 * string, an `eval` and a heredoc fed to a shell follow the command that runs them (`via`).
 * @param {string} s @returns {Cmd[]} */
export function lexCommands(s) {
  return lex(s, "").cmds;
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

/** The words from the real executable on: drops `VAR=x`, every WRAPPERS word with its options and
 * arguments (`rtk proxy -- …`, `timeout 5 …`, `nice -n 5 …`, `then …`), and a word that is one
 * whole substitution (`$(true)`, a backtick one as the reader writes it): it may expand to nothing,
 * so the words after it are read as the command (fail closed).
 * @param {string[]} words @returns {string[]} */
export function stripRunWords(words) {
  let i = 0;
  while (i < words.length) {
    const w = words[i] ?? "";
    const wrap = WRAPPERS.get(w);
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || /^\$\([\s\S]*\)$/.test(w)) i += 1;
    else if (!wrap) break;
    else i = skipWrapper(words, i + 1, wrap);
    if (i < 0) return [];
  }
  return words.slice(i);
}

/** Shell options that take the NEXT word as their value (`-o pipefail`, `+O extglob`,
 * `--rcfile f`); a short-option cluster ending in `o`/`O` (`-eo pipefail`) does too. */
const SHELL_VALUE_RE = /^(?:[-+][A-Za-z]*[oO]|--(?:rcfile|init-file))$/;

/** Where a shell segment takes its commands from, read past its options as bash does: `-c` →
 * the first word after the options is the command string (`bash -c -e 'x'` too); `-s` or no
 * word left → stdin; any other word → a script file (stdin is data then). Null: not a shell.
 * @param {Seg} seg @returns {{ from: "c", cmd: string } | { from: "stdin" } | { from: "file" } | null} */
function shellRead(seg) {
  const words = stripRunWords(seg);
  if (!SHELLS.has(baseName(words[0] ?? ""))) return null;
  const { c, stdin, i } = shellOptions(words);
  if (c) return { from: "c", cmd: words[i] ?? "" };
  return stdin || i >= words.length ? { from: "stdin" } : { from: "file" };
}

/** A shell's options: whether `-c` / `-s` is among them, and the index of the first word after
 * them (`--` or `-` ends them). @param {Seg} words the shell word first */
function shellOptions(words) {
  let c = false;
  let stdin = false;
  let i = 1;
  for (let w = words[i] ?? ""; /^[-+]/.test(w); w = words[i] ?? "") {
    i += 1;
    if (w === "--" || w === "-") break;
    if (/^-[A-Za-z]+$/.test(w)) {
      c ||= w.includes("c");
      stdin ||= w.includes("s");
    }
    if (SHELL_VALUE_RE.test(w)) i += 1;
  }
  return { c, stdin, i };
}

/** The command text a segment runs as shell code: the string of `sh|bash|zsh|dash -c` (`child`:
 * a child shell runs it), or the words of `eval` joined by spaces (as `eval` joins them; this
 * shell runs them). Null: none.
 * @param {Seg} seg @returns {{ cmd: string, child: boolean } | null} */
function innerCommand(seg) {
  const words = stripRunWords(seg);
  if (words[0] === "eval") {
    const cmd = words.slice(words[1] === "--" ? 2 : 1).join(" ");
    return cmd ? { cmd, child: false } : null;
  }
  const read = shellRead(seg);
  return read?.from === "c" ? { cmd: read.cmd, child: true } : null;
}

/** What a command reads as: its segments, the segments of command substitutions that run from
 * double quotes or expanding heredoc bodies, the quoted-delimiter heredoc bodies with the segment
 * fed them, the text of its `#` comments (not commands; the framework-merge check reads a repo
 * named there, as it always has), and whether the text has only the characters of the bare
 * routine push shape. `literalDollars`: every `$` of the text is literal (inside single quotes or
 * backslash-escaped), so a `$` left in a word expands nothing. `unreadable`: the command nests past
 * the reader's depth budget (`READ_DEPTH`), nothing of it was read; a gate must refuse it.
 * @typedef {{ segs: Seg[], subst: Seg[], scripts: { intro: Seg, body: string }[], comments: string[], literalDollars: boolean, bare: boolean, unreadable: boolean }} ShellRead */

// A command substitution (`$(…)`, backticks) inside double quotes or inside the body of a heredoc
// with an UNQUOTED delimiter still runs (bash(1) "Here Documents": no quoting in the delimiter →
// the body undergoes command substitution). The lexer reads those as data, so their bodies are
// pulled out here and read as commands. Single quotes, a quoted delimiter (`<<'EOF'`, `<<"EOF"`,
// `<<\EOF`) and a comment stay data.

/** The last index of a `$( … )` or backtick substitution starting at `i`, or -1 when none starts
 * there. Quote-aware, so its own quotes do not end an outer double-quoted run.
 * @param {string} s @param {number} i @returns {number} */
function substitutionEnd(s, i) {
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
 * `$((` or `$[` opens one (`"((cat <<X) )"` is literal text in both shells).
 * @param {string} s @returns {string} */
function maskShifts(s) {
  /** @type {Set<number>} */
  const shifts = new Set();
  let dq = false;
  for (let i = 0; s.includes("<<") && i < s.length; i++) {
    const skip = dq ? (s[i] === "\\" ? i + 1 : -1) : skipData(s, i);
    if (skip !== -1) i = skip;
    else if (s[i] === '"') dq = !dq;
    else if (!dq || s[i] === "$") for (const k of arithAt(s, i)) shifts.add(k);
  }
  return s.replace(/<</g, (m, /** @type {number} */ at) => (shifts.has(at) ? "≪" : m));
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
      let end = i + 1;
      while (end < s.length && s[end] !== "`") end += s[end] === "\\" ? 2 : 1;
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
function quotedSubstitutions(s, comments) {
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

/** Segments of the substitutions that run from double quotes or expanding heredoc bodies, at
 * any nesting, also inside the shell code a segment hands on (a `-c` string, `eval` words, a
 * heredoc body fed to a shell), which is read in full the same way. Each runs in a child scope.
 * One level of the reader's depth budget (it replaced a silent cut-off at 8 levels, #128). A text
 * reached twice (a payload is also a substitution body: `"$(eval "$(…)")"`) is read once per call
 * (`seen`), and a segment is listed once, so the work grows with the nesting, not 2^nesting.
 * @param {string} cmd @param {Map<string, Seg[]>} [seen] @returns {Seg[]} */
function substSegments(cmd, seen = new Map()) {
  const known = seen.get(cmd);
  if (known) return known;
  const segs = nested(() => {
    const inner = lex(cmd, "").payloads.flatMap((p) => substSegments(p, seen));
    const bodies = quotedSubstitutions(cmd).flatMap((b) => [
      ...lex(b, childScope("")).segs,
      ...substSegments(b, seen),
    ]);
    return [...new Set([...bodies, ...inner])];
  });
  seen.set(cmd, segs);
  return segs;
}

/** Quoted-delimiter heredoc bodies (`<<'EOF'`, `<<"EOF"`) with the segment that receives them on
 * stdin (the last segment of the line before `<<`). An unterminated body runs to the end.
 * @param {string} cmd @returns {{ intro: Seg, body: string }[]} */
function quotedHeredocs(cmd) {
  const lines = cmd.split("\n");
  /** @type {{ intro: Seg, body: string }[]} */
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const m = /<<-?\s*(['"])([A-Za-z_][A-Za-z0-9_]*)\1/.exec(line);
    if (!m) continue;
    let j = i + 1;
    while (j < lines.length && (lines[j] ?? "").trim() !== m[2]) j++;
    const intro = lexSegments(line.split("<<")[0] ?? "").at(-1) ?? [];
    out.push({ intro, body: lines.slice(i + 1, j).join("\n") });
    i = Math.min(j, lines.length - 1);
  }
  return out;
}

/** Is every `$` of the text literal (single-quoted or backslash-escaped)? A backtick outside single
 * quotes counts as a `$` (the reader writes it as `$( … )`). @param {string} s */
function dollarsLiteral(s) {
  let dq = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") i++;
    else if (c === "'" && !dq) i = s.indexOf("'", i + 1) === -1 ? s.length : s.indexOf("'", i + 1);
    else if (c === '"') dq = !dq;
    else if (c === "$" || c === "`") return false;
  }
  return true;
}

/** THE reader's entry: a command read once for the consequential matchers. Past the depth budget
 * nothing of it is read: `unreadable` is set and every list is empty.
 * @param {string} raw @returns {ShellRead} */
export function readShell(raw) {
  /** @type {string[]} */
  const comments = [];
  try {
    const cmd = maskShifts(raw);
    quotedSubstitutions(cmd, comments);
    return {
      segs: lexSegments(cmd),
      subst: substSegments(cmd),
      scripts: quotedHeredocs(cmd),
      comments,
      literalDollars: dollarsLiteral(cmd),
      bare: /^[\sA-Za-z0-9._/~-]*$/.test(cmd),
      unreadable: false,
    };
  } catch (e) {
    if (!(e instanceof ShellTooDeep)) throw e;
    return { segs: [], subst: [], scripts: [], comments: [], literalDollars: false, bare: false, unreadable: true }; // prettier-ignore
  }
}
