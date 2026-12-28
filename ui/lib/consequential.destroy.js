/** The facts the two destructive guards need (#264), from the one shell reader (`readShell` in
 * shell-read.js), so a command is read the way the shell runs it: a dangerous command is found in
 * any word order and behind any program that runs its words. Run by plugin/hooks/shell-read.mjs
 * `--destroy`; the guards (block-destructive-git.sh, block-destructive-shell.sh) refuse what it
 * finds, PLUS what their own raw patterns (the decision before #264) find, unless the line is one
 * of a closed list of plain text forms (`text`, from `plainText` alone).
 * Imports only the reader and `gitReadings`, so the PreToolUse hook loads it fast. */
import { ShellTooDeep, baseName, lexCommands, readShell } from "./shell-read.js";
import { gitReadings } from "./consequential.worktree.js";

/** @typedef {import("./shell-read.js").Seg} Seg */
/** `git`: a git that discards work runs; `del`: a forced recursive delete runs; `device`: a write
 * onto a real device; `text`: the line is a plain text form (`plainText`), the only way out of the
 * guards' raw patterns.
 * @typedef {{ git: boolean, del: boolean, device: boolean, text: boolean }} DestroyFacts */

/** The git verbs that discard or rewrite uncommitted work: the guard's declared list. */
const GIT_DESTROY = new Set(["reset", "checkout", "restore", "stash", "clean"]);
/** The commands that only read or print, compared by exact name (no path). */
const READ_CMDS = new Set(
  "cd echo printf cat head tail wc ls pwd true grep egrep fgrep jq tee issuekit".split(" "),
);
const GIT_READS = new Set(["log", "grep", "show", "diff", "status"]);
const GH_READS = new Set(["issue", "pr", "search"]);
/** The device files a write onto is harmless. */
const HARMLESS_DEV = /^\/dev\/(?:null|zero|stdout|stderr|tty|fd\/\d+)$/;
/** How deep a word that holds a command is read again before the read gives up (the guard asks). */
const REREAD_DEPTH = 8;

/** @param {string} w */
const realDevice = (w) => /^\/dev\/[A-Za-z0-9]/.test(w) && !HARMLESS_DEV.test(w);

/** Does one git reading (its words from the verb on) discard work? `stash list` and `stash show`
 * only read; `switch` discards only when forced. @param {string[]} a */
function gitDestroys([verb = "", ...rest]) {
  if (verb === "stash") return rest[0] !== "list" && rest[0] !== "show";
  if (verb === "switch") return rest.some((w) => w === "-f" || longOf(w, ["force", "discard-changes"])); // prettier-ignore
  return GIT_DESTROY.has(verb);
}

/** Is `w` a long option that is one of `names` or a shortened form of it (GNU reads a prefix)?
 * @param {string} w @param {string[]} names */
function longOf(w, names) {
  const o = w.startsWith("--") ? w.slice(2) : "";
  return o !== "" && names.some((n) => n.startsWith(o));
}

/** Do the words after `rm` ask for a recursive AND a forced delete, short, long or mixed, in any
 * order, until a `--`? @param {string[]} args */
function forcedRecursive(args) {
  let r = false;
  let f = false;
  for (const a of args) {
    if (a === "--") break;
    if (a.startsWith("--")) {
      r ||= longOf(a, ["recursive"]);
      f ||= longOf(a, ["force"]);
    } else if (/^-[A-Za-z]+$/.test(a)) {
      r ||= /[rR]/.test(a);
      f ||= /[fF]/.test(a);
    }
  }
  return r && f;
}

/** Does `tee`, `cp` or `mv` with these words write onto a real device? `tee`: any file it names;
 * `cp`/`mv`: the target (the last word, or the one of `-t`/`--target-directory`).
 * @param {string} name @param {string[]} args */
function writesDevice(name, args) {
  if (name === "tee") return args.some((a) => !a.startsWith("-") && realDevice(a));
  const targets = [args.at(-1) ?? ""];
  args.forEach((a, i) => {
    if (a === "-t") targets.push(args[i + 1] ?? "");
    else if (a.startsWith("--target-directory=")) targets.push(a.slice(19));
  });
  return targets.some(realDevice);
}

/** The options a git read may carry and still only print (fail closed): long ones by their exact
 * name (a value after `=` allowed; git also reads a shortened one, which is not on the list), and
 * short letters alone or in one cluster, with a count after them (`-5`, `-n5`). None takes a
 * program or a file to write. */
const GIT_READ_LONG = new Set(
  "grep oneline max-count format pretty stat name-only name-status all author since until no-color count fixed-strings ignore-case extended-regexp word-regexp line-number files-with-matches invert-match short porcelain".split(" "), // prettier-ignore
);
const GIT_READ_SHORT = /^-(?:\d+|[eEFGilnpsvw]+\d*)$/;

/** @param {string} a an option word of a git read @returns {boolean} */
const vettedGitOption = (a) =>
  a.startsWith("--") ? GIT_READ_LONG.has(a.slice(2).split("=")[0] ?? "") : GIT_READ_SHORT.test(a);

/** A git that only reads: between `git` and a read verb stand only `-C <folder>` (two words) and
 * `--no-pager`, in any order, and every option after the verb, up to a `--`, is vetted.
 * @param {string[]} w the words from `git` on */
function gitReadsOnly(w) {
  let i = 1;
  for (;;) {
    if (w[i] === "-C" && w[i + 1] !== undefined) i += 2;
    else if (w[i] === "--no-pager") i += 1;
    else break;
  }
  if (!GIT_READS.has(w[i] ?? "")) return false;
  const rest = w.slice(i + 1);
  const end = rest.indexOf("--");
  return rest.slice(0, end === -1 ? undefined : end).every((a) => !a.startsWith("-") || vettedGitOption(a)); // prettier-ignore
}

/** Does this command only read or print? (Used to skip it while looking for a dangerous command;
 * it never lets a line pass: only `plainText` does.) Only `rtk` or `rtk proxy` may stand in front, with no
 * option; any other word in front (a variable, another wrapper) makes it not text.
 * @param {Seg} seg @returns {boolean} */
export function readsOnly(seg) {
  const w = seg[0] === "rtk" ? seg.slice(seg[1] === "proxy" ? 2 : 1) : seg;
  const name = w[0] ?? "";
  if (READ_CMDS.has(name)) return name !== "tee" || !writesDevice("tee", w.slice(1));
  if (name === "rg") return !w.some((a) => a.startsWith("--pre") || a.startsWith("--hostname-bin")); // prettier-ignore
  if (name === "node") return baseName(w[1] ?? "") === "issuekit.js";
  if (name === "gh") return GH_READS.has(w[1] ?? "");
  return name === "git" && gitReadsOnly(w);
}

/** `readShell`, refused past the depth budget: a text that cannot be read has no facts.
 * @param {string} cmd @returns {Seg[]} the segments and the substitutions that run */
function running(cmd) {
  const r = readShell(cmd);
  if (r.unreadable) throw new ShellTooDeep();
  return [...r.segs, ...r.subst];
}

/** Look at every word position of a command that does not only read: a `git`, an `rm`, a `tee`,
 * `cp` or `mv` there runs with the words after it (`xargs`, `find -exec`, `timeout` …); a word that
 * holds a space is read again as a command (`ssh host '…'`), once per text (`seen`).
 * @param {Seg} seg @param {DestroyFacts} found @param {Set<string>} seen @param {number} depth */
function scan(seg, found, seen, depth) {
  seg.forEach((w, i) => {
    const name = baseName(w);
    if (name === "git" && gitReadings(seg.slice(i)).some(gitDestroys)) found.git = true;
    if (name === "rm" && forcedRecursive(seg.slice(i + 1))) found.del = true;
    if (/^(?:tee|cp|mv)$/.test(name) && writesDevice(name, seg.slice(i + 1))) found.device = true; // prettier-ignore
    if (!/\s/.test(w) || seen.has(w)) return;
    seen.add(w);
    if (depth >= REREAD_DEPTH) throw new ShellTooDeep();
    for (const s of running(w)) if (!readsOnly(s)) scan(s, found, seen, depth + 1);
  });
}

/** Does a redirection of the line write onto a real device? @param {string} cmd */
function redirectsToDevice(cmd) {
  const onto = (/** @type {import("./shell-read.js").Word[]} */ ws) =>
    ws.some((w, i) => !!w.operand && realDevice(w.text) && !!ws[i - 1]?.text.includes(">"));
  return lexCommands(cmd).some((c) => onto(c.words));
}

/** One word of a plain line: a single-quoted text, a double-quoted text with no `$`, backquote,
 * backslash or `!` in it, or a bare word of plain characters (not led by `=`, which zsh expands);
 * then a blank or the end. A newline outside quotes ends the match, so the line is not plain. */
const PLAIN_WORD = /[ \t]*(?:'([^']*)'|"([^"$`\\!]*)"|([\w./:,+@%-][\w./:=,+@%-]*))(?=[ \t]|$)/y;
/** A control character (other than tab and newline inside a quoted text). */
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/; // eslint-disable-line no-control-regex
/** A bare word the guards look for: a command they refuse, a `dd` target, a device. Such a word
 * must stand inside quotes for the line to be text. */
const GUARDED_BARE = /^(?:git|rm|dd|mkfs(?:\..*)?|shred|truncate|of=.*)$|\/dev\//;
/** @param {string} names @returns {Set<string>} */
const set = (names) => new Set(names.split(" ").filter(Boolean));
/** The closed lists of options each plain form may carry (by its unquoted text): `short` a cluster
 * of these letters only, `long` these names only (a value after `=` allowed), `end` whether a `--`
 * ends the options. Anything else is not plain. printf takes none (`-v` names a variable, whose
 * subscript bash evaluates). git commit: message, all, quiet, signoff only (no amend or reuse, no
 * file or template, no editor or program, no config, no hook skip, no author or date). issuekit: the
 * text and choice options of its record verbs only (no file option).
 * @type {Record<string, { short: RegExp | null, long: Set<string>, end: boolean }>} */
const PLAIN_OPTIONS = {
  echo: { short: /^-[neE]+$/, long: set(""), end: false },
  printf: { short: null, long: set(""), end: false },
  grep: { short: /^-[A-Za-z0-9]+$/, long: set("fixed-strings ignore-case line-number count files-with-matches recursive extended-regexp word-regexp invert-match regexp include exclude"), end: true }, // prettier-ignore
  rg: { short: /^-[A-Za-eg-y0-9]+$/, long: set("fixed-strings ignore-case smart-case line-number count files-with-matches word-regexp invert-match only-matching regexp glob type hidden no-ignore no-heading max-count context after-context before-context"), end: true }, // prettier-ignore
  "git commit": { short: /^-[amqs]+$/, long: set("message all quiet signoff"), end: true },
  issuekit: { short: null, long: set("body title note result cause fix repo"), end: false },
};

/** `rg` by its name or from a system folder. */
const RG = /^(?:\/(?:opt\/homebrew|usr|usr\/local)\/bin\/)?rg$/;
/** A search's output cut or counted at the end of the line: one `head`, `tail` or `wc` that takes
 * only short options and counts, so it reads the pipe and runs nothing. A `|` inside quotes never
 * passes: the text before it then holds an open quote and is not plain. */
const SHORTENED =
  /[ \t]*\|[ \t]*(?:rtk[ \t]+(?:proxy[ \t]+)?)?(?:head|tail|wc)(?:[ \t]+-[A-Za-z0-9]+|[ \t]+\d+)*[ \t]*$/;

/** The words of `cmd` when the whole line is plain words, else null. @param {string} cmd
 * @returns {{ text: string, bare: boolean }[] | null} */
function plainWords(cmd) {
  if (CONTROL.test(cmd)) return null;
  const words = [];
  let end = 0;
  PLAIN_WORD.lastIndex = 0;
  for (let m = PLAIN_WORD.exec(cmd); m; m = PLAIN_WORD.exec(cmd)) {
    words.push({ text: m[1] ?? m[2] ?? m[3] ?? "", bare: m[3] !== undefined });
    end = PLAIN_WORD.lastIndex;
  }
  return /^[ \t]*$/.test(cmd.slice(end)) ? words : null;
}

/** May this option (its decoded text) stand on a plain line of `form`? @param {string} form
 * @param {string} o */
function plainOption(form, o) {
  const p = PLAIN_OPTIONS[form];
  if (!p) return false;
  if (o === "--") return p.end;
  if (o.startsWith("--")) return p.long.has(o.slice(2).split("=")[0] ?? "");
  return !!p.short?.test(o);
}

/** THE ONLY WAY a line the guards refuse passes (#264, the owner's narrow rule): the whole line is
 * one command of a closed list of plain forms, which only print, search or record text, and every
 * word the guards look for stands inside quotes. The forms, with `rtk` or `rtk proxy` in front or
 * not: `echo`, `printf` (no option), `grep` and `rg` (vetted options; their output may go to one
 * `head`, `tail` or `wc`, #202), `git commit`, `issuekit`. Anything
 * else (a second command, a pipe, a redirect, a substitution, an expansion, another quoting, a
 * word next to a quote) is not text, and the guards decide as before #264. @param {string} cmd */
export function plainText(cmd) {
  const line = cmd.replace(SHORTENED, "");
  const w = plainWords(line);
  if (!w) return false;
  const bare = (/** @type {string} */ t) => w[0]?.bare === true && w[0].text === t;
  if (bare("rtk")) {
    w.shift();
    if (bare("proxy")) w.shift();
  }
  const [head, ...rest] = w;
  if (!head?.bare) return false;
  let form = RG.test(head.text) ? "rg" : head.text;
  if (line !== cmd && form !== "grep" && form !== "rg") return false;
  if (form === "git") {
    if (!rest[0]?.bare || rest[0].text !== "commit") return false;
    form = "git commit";
    rest.shift();
  } else if (!["echo", "printf", "grep", "rg", "issuekit"].includes(form)) return false;
  return plainArgs(form, rest);
}

/** Are the words after the command of `form` plain? The quote origin counts only for the guarded
 * words (they must be quoted); an option is judged by its decoded text, quoted or not, because the
 * command reads it after the quotes are gone, until a `--` ends the options.
 * @param {string} form @param {{ text: string, bare: boolean }[]} args */
function plainArgs(form, args) {
  let options = true;
  for (const a of args) {
    if (a.bare && GUARDED_BARE.test(a.text)) return false;
    if (!options || !a.text.startsWith("-")) continue;
    if (!plainOption(form, a.text)) return false;
    if (a.text === "--") options = false;
  }
  return true;
}

/** The facts of `cmd` for the destructive guards, from ONE read of it (plus the words read again).
 * A plain text line (`plainText`) has no facts but `text`. Throws `ShellTooDeep` when it cannot be
 * read: the guard then asks. @param {string} cmd @returns {DestroyFacts} */
export function readDestroyFacts(cmd) {
  if (plainText(cmd)) return { git: false, del: false, device: false, text: true };
  const segs = running(cmd);
  /** @type {DestroyFacts} */
  const found = { git: false, del: false, device: redirectsToDevice(cmd), text: false };
  const seen = new Set([cmd]);
  for (const seg of segs) if (!readsOnly(seg)) scan(seg, found, seen, 0);
  return found;
}
