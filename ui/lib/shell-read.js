/** The one shell reader (#138): a command split into segments of shell-unquoted words, as the
 * shell would run them. It opens `$(…)`, backticks, heredocs fed to a shell that reads stdin, and
 * the string of `sh|bash|zsh|dash -c` and `eval`. `readShell` adds what the consequential
 * matchers need beyond the segments (substitutions that still run, quoted-delimiter heredoc
 * scripts, comments, literal dollars, the bare shape): nothing outside this file reads the
 * command text. `lexCommands` gives the same pass as commands whose words keep their provenance
 * (#140's reader, absorbed: expansion, unclosed quote, redirection), with their separators and
 * child shells; shell-read.cmd.js reads those (the folder, the commit count, redirections) for the
 * identity hook and issuekit commit. Imports ONLY shell-read.scan.js (#170: the depth budget, the
 * heredoc word and body, the substitution scan), which imports nothing: the PreToolUse hook loads
 * consequential.issue.js on its own, and this pair is its one sibling. */
import {
  READ_DEPTH,
  ShellTooDeep,
  heredocBody,
  heredocOp,
  maskShifts,
  nested,
  quotedSubstitutions,
  substitutionEnd,
} from "./shell-read.scan.js";

export { READ_DEPTH, ShellTooDeep };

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
    // #337: `full-gate <the gate>` runs the gate's words as its command, queued or directly.
    ["full-gate", {}],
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
 * `reads`: each unquoted substitution already read in this word, by its offset and text in `text`
 * (#170: an `eval` / `-c` re-read of the word skips that same occurrence, so depth is not 2^n).
 * @typedef {{ text: string, expand: boolean, unclosed: boolean, quoted?: boolean, redir?: boolean, dup?: boolean, operand?: boolean, subst?: boolean, held?: boolean, reads?: Read[] }} Word */
/** A substitution already read: where its `$(` stands in a text and its whole text there.
 * @typedef {{ at: number, text: string }} Read */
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
 * the last command of this level. `read`: the substitutions of this text the level that handed it
 * on has read already (offset → text), skipped here. `scripts`: each quoted-delimiter heredoc of
 * every text this level runs, with the argv of the command that receives it.
 * @typedef {{ s: string, i: number, cmds: Cmd[], words: Word[], word: Word | null, drop: boolean, heredocs: { delim: string, strip: boolean, expand: boolean, words: Word[], scope: string, word: Word }[], base: string, scopes: string[], subst: Cmd[], payloads: string[], last: Cmd | null, read: Map<number, string>, scripts: Script[] }} Lex */
/** A quoted-delimiter heredoc body (`<<'X'`, `<<"X"`, `<<\X`, `<<X""`) with the command it is fed
 * to (`intro`); a runner there runs it as a script (consequential.js `spendIn`).
 * @typedef {{ intro: Seg, body: string }} Script */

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
    const inner = innerCommand(
      argv,
      L.words.filter((w) => !w.redir && !w.operand),
    );
    if (inner !== null) {
      L.payloads.push(inner.cmd);
      // `eval` runs in this shell; a shell's `-c` string in a child shell.
      const sub = lex(inner.cmd, inner.child ? childScope(here) : here, inner.read);
      L.cmds.push(...withVia(sub.cmds, inner.child ? "c" : "eval"));
      L.scripts.push(...sub.scripts);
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
  /** @type {Word} */
  const word = { text: h.delim, expand: false, unclosed: false, quoted: !h.expand, operand: true };
  L.words.push(word);
  L.heredocs.push({ ...h, words: L.words, scope: scopeNow(L), word });
  L.i = h.end - 1;
}
/** At a newline: skip each pending heredoc body; a quoted-delimiter one is listed as a script of
 * its command; a body fed to a shell that reads its commands from stdin is lexed as commands.
 * @param {Lex} L */
function skipHeredocBodies(L) {
  for (const h of L.heredocs) {
    const { lines, at } = heredocBody(L.s, L.i + 1, h);
    L.i = at - 1;
    const body = lines.join("\n");
    if (!h.expand) L.scripts.push({ intro: argvOf(h.words), body });
    if (shellRead(argvOf(h.words))?.from !== "stdin") continue;
    L.payloads.push(body);
    const sub = lex(body, childScope(h.scope));
    L.cmds.push(...withVia(sub.cmds, "stdin"));
    L.scripts.push(...sub.scripts);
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
 * and come right before the command (`via` "subst"). The word keeps it in `reads`; one the
 * handing level read already (`L.read`: same offset, same text) is kept as text only. @param {Lex} L */
function lexSubst(L) {
  const end = substitutionEnd(L.s, L.i);
  const open = L.s[L.i] === "$" ? 2 : 1;
  const w = cur(L);
  const body = L.s.slice(L.i + open, end);
  const text = `$(${body}${end < L.s.length ? ")" : ""}`;
  (w.reads ??= []).push({ at: w.text.length, text });
  w.text += text;
  w.expand = true;
  w.subst = true;
  if (end >= L.s.length) w.unclosed = true;
  const done = L.read.get(L.i) === L.s.slice(L.i, end + 1);
  L.i = end;
  if (done) return;
  const inner = lex(body, childScope(scopeNow(L)));
  L.subst.push(...withVia(inner.cmds, "subst"));
  L.payloads.push(...inner.payloads);
  L.scripts.push(...inner.scripts);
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
 * on, with `read` the substitutions of it already read (skipped). One level of the depth budget.
 * @param {string} s @param {string} base @param {Map<number, string>} [read]
 * @returns {{ cmds: Cmd[], segs: Seg[], payloads: string[], scripts: Script[] }} */
function lex(s, base, read = new Map()) {
  return nested(() => {
    /** @type {Lex} */
    const L = {
      ...{ s: maskShifts(s), i: 0, cmds: [], words: [], word: null, drop: false, heredocs: [] },
      ...{ base, scopes: [], subst: [], payloads: [], last: null, read, scripts: [] },
    };
    for (; L.i < s.length; L.i++) lexChar(L, s[L.i] ?? "");
    endSeg(L);
    return { cmds: L.cmds, segs: L.cmds.map((c) => c.argv).filter((a) => a.length), payloads: L.payloads, scripts: L.scripts }; // prettier-ignore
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
 * shell runs them). Null: none. `read`: the substitutions of those words the reader read already,
 * by their offset in `cmd` (`words`: the Word of each word of `seg`).
 * @param {Seg} seg @param {Word[]} words
 * @returns {{ cmd: string, child: boolean, read: Map<number, string> } | null} */
function innerCommand(seg, words) {
  const run = stripRunWords(seg);
  const at = seg.length - run.length;
  if (run[0] === "eval") {
    const from = at + (run[1] === "--" ? 2 : 1);
    const cmd = seg.slice(from).join(" ");
    return cmd ? { cmd, child: false, read: readsAt(words.slice(from)) } : null;
  }
  const sh = shellRead(seg);
  if (sh?.from !== "c") return null;
  const k = at + shellOptions(run).i;
  return { cmd: sh.cmd, child: true, read: readsAt(words.slice(k, k + 1)) };
}
/** The substitutions read in `words`, by their offset in the words joined by spaces.
 * @param {Word[]} words */
function readsAt(words) {
  /** @type {Map<number, string>} */
  const read = new Map();
  let off = 0;
  for (const w of words) {
    for (const r of w.reads ?? []) read.set(off + r.at, r.text);
    off += w.text.length + 1;
  }
  return read;
}

/** What a command reads as: its segments, the segments of command substitutions that run from
 * double quotes or expanding heredoc bodies, the quoted-delimiter heredoc bodies with the segment
 * fed them, the text of its `#` comments (not commands; the framework-merge check reads a repo
 * named there, as it always has), and whether the text has only the characters of the bare
 * routine push shape. `literalDollars`: every `$` of the text is literal (inside single quotes or
 * backslash-escaped), so a `$` left in a word expands nothing. `unreadable`: the command nests past
 * the reader's depth budget (`READ_DEPTH`), nothing of it was read; a gate must refuse it.
 * @typedef {{ segs: Seg[], subst: Seg[], scripts: { intro: Seg, body: string }[], comments: string[], literalDollars: boolean, bare: boolean, unreadable: boolean }} ShellRead */

/** Segments of the substitutions that run from double quotes or expanding heredoc bodies, at
 * any nesting, also inside the shell code a segment hands on (a `-c` string, `eval` words, a
 * heredoc body fed to a shell), which is read in full the same way. Each runs in a child scope.
 * One level of the reader's depth budget (it replaced a silent cut-off at 8 levels, #128). A text
 * reached twice (a payload is also a substitution body: `"$(eval "$(…)")"`) is read once per call
 * (`seen`), and a segment is listed once, so the work grows with the nesting, not 2^nesting.
 * The scripts of each such body go to `scripts` (#170: a heredoc in a double-quoted `$( )`).
 * @param {string} cmd @param {Script[]} scripts @param {Map<string, Seg[]>} [seen] @returns {Seg[]} */
function substSegments(cmd, scripts, seen = new Map()) {
  const known = seen.get(cmd);
  if (known) return known;
  const segs = nested(() => {
    const inner = lex(cmd, "").payloads.flatMap((p) => substSegments(p, scripts, seen));
    const bodies = quotedSubstitutions(cmd).flatMap((b) => {
      const read = lex(b, childScope(""));
      scripts.push(...read.scripts);
      return [...read.segs, ...substSegments(b, scripts, seen)];
    });
    return [...new Set([...bodies, ...inner])];
  });
  seen.set(cmd, segs);
  return segs;
}

/** The heredoc word at `i`, or null when none is read there (a delimiter the lexer refuses, in
 * text it never runs as code). @param {string} s @param {number} i */
function opAt(s, i) {
  try {
    return heredocOp(s, i);
  } catch (e) {
    if (e instanceof ShellTooDeep) return null;
    throw e;
  }
}
/** The line pass (#170, it replaced a regex): on every line, outside heredoc bodies, each `<<`
 * whose word starts with a name in quotes (`<<'EOF'`, `<<-"EOF"`), wherever it stands (also in
 * quoted text, as before #170), with its body from the next line to its delimiter line (`heredocBody`;
 * an unterminated one runs to the end) and the last segment of the line before the line's first
 * `<<`. The lexer lists every other form where it runs (`lex` → `scripts`).
 * @param {string} cmd @returns {Script[]} */
function quotedHeredocs(cmd) {
  /** @type {Script[]} */
  const out = [];
  let line = 0;
  /** @type {{ delim: string, strip: boolean }[]} */
  let docs = [];
  for (let i = 0; i <= cmd.length; i++) {
    if (i < cmd.length && cmd[i] !== "\n") {
      i = lineOp(cmd, i, docs);
      continue;
    }
    const intro = docs.length ? (lexSegments(cmd.slice(line, i).split("<<")[0] ?? "").at(-1) ?? []) : []; // prettier-ignore
    let at = i + 1;
    for (const h of docs) {
      const b = heredocBody(cmd, i + 1, h);
      out.push({ intro, body: b.lines.join("\n") });
      at = Math.max(at, b.at);
    }
    docs = [];
    i = at - 1;
    line = at;
  }
  return out;
}
/** The line pass at `i`: a `<<` whose word starts with a name in quotes goes to `docs` (that name
 * its delimiter). Returns the last index read. @param {string} cmd @param {number} i
 * @param {{ delim: string, strip: boolean }[]} docs */
function lineOp(cmd, i, docs) {
  if (cmd.startsWith("<<<", i)) return i + 2;
  const h = cmd.startsWith("<<", i) ? opAt(cmd, i) : null;
  if (!h) return i;
  const name = /^-?[ \t]*(['"])([A-Za-z_]\w*)\1/.exec(cmd.slice(i + 2, h.end))?.[2];
  if (name) docs.push({ delim: name, strip: h.strip });
  return h.end - 1;
}
/** Each script once (the lexer and the line pass find most twice). @param {Script[]} all */
function uniqueScripts(all) {
  const seen = new Set();
  return all.filter((s) => {
    const key = JSON.stringify(s);
    return !seen.has(key) && !!seen.add(key);
  });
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
  /** @type {Script[]} */
  const scripts = [];
  try {
    const cmd = maskShifts(raw);
    quotedSubstitutions(cmd, comments);
    const top = lex(cmd, "");
    return {
      segs: top.segs,
      subst: substSegments(cmd, scripts),
      scripts: uniqueScripts([...quotedHeredocs(cmd), ...top.scripts, ...scripts]),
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
