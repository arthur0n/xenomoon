/** Readings of the one shell reader's commands (`lexCommands` in shell-read.js, #138), moved here
 * from the second reader #140 brought (commit-message.js, absorbed): the redirections of a
 * command, the folder a command runs in, how many `git commit`s a command runs, and which GitHub
 * issue references a message holds outside a project's issues repo. Pure; it reads the commands
 * and words the reader made, never the command text. */
import { baseName, lexCommands } from "./shell-read.js";
import { gitOptionKind } from "./remote-write.js";

/** @typedef {import("./shell-read.js").Word} Word */
/** @typedef {import("./shell-read.js").Cmd} Cmd */

// ── redirections ─────────────────────────────────────────────────────────────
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

// ── the folder a command runs in ─────────────────────────────────────────────
/** Separators that run a side in a subshell (`|`, `&`) or make a `cd` conditional (`||`). */
const UNSURE_SEPS = new Set(["|", "||", "&"]);
/** A word bash may rewrite before cd sees it: tilde, glob or brace expansion. */
const REWRITTEN = /^~|[*?[\]{}]/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** `to` taken from the folder `from` ("" = the starting folder), as `cd` and git's -C do (`git help
 * git`, -C: a non-absolute path is relative to the preceding one, an empty one leaves it unchanged).
 * @param {string} from @param {string} to */
export const joinDir = (from, to) =>
  !to ? from : to.startsWith("/") || !from ? to : `${from.replace(/\/+$/, "")}/${to}`;

/** Where `cd <words>` goes from `from`, or why it cannot be read. @param {Word[]} arg @param {string} from */
function cdTarget(arg, from) {
  const w = arg[0];
  if (arg.length !== 1 || !w?.text || w.text.startsWith("-"))
    return { why: "a cd with no folder, an option or several arguments" };
  if (w.expand || w.unclosed || REWRITTEN.test(w.text))
    return { why: `cd ${w.text} uses a shell expansion` };
  return { dir: joinDir(from, w.text) };
}

/** How one command moves the shell's folder: not at all (null), to a folder, or unreadably.
 * @param {Cmd} cmd @param {string} from @returns {{ dir: string } | { why: string } | null} */
function moveOf(cmd, from) {
  const all = dropRedirections(cmd.words).words;
  const words = all.slice(
    Math.max(
      0,
      all.findIndex((w) => !ASSIGNMENT.test(w.text)),
    ),
  );
  const head = words[0]?.text ?? "";
  const next = words[1]?.text ?? "";
  if (["pushd", "popd"].includes(head)) return { why: `${head} changes the folder` };
  if (["builtin", "command", "rtk"].includes(head) && ["cd", "pushd", "popd"].includes(next))
    return { why: `\`${head} ${next}\` changes the folder` };
  return head === "cd" ? cdTarget(words.slice(1), from) : null;
}

/** The folder command `k` runs in, relative to where the command starts ("" = there): every earlier
 * `cd` in its own shell (the same child shell or one around it) applies, a `cd` in a closed child
 * shell does not (`( … )`, `$( … )`, backticks, a shell's `-c` string: the reader's `groups`). A move
 * the reader cannot follow (an expansion, pushd/popd, a `cd` in a pipe or behind `||` / `&`) gives
 * `dir: null` and why. @param {Cmd[]} cmds @param {number} k
 * @returns {{ dir: string, why: null } | { dir: null, why: string }} */
export function folderAt(cmds, k) {
  const at = cmds[k]?.groups ?? [];
  const unsure = { dir: null, why: "a cd is joined by |, || or &, so it may not apply" };
  let dir = "";
  let moved = false;
  for (let j = 0; j < k; j++) {
    const cmd = /** @type {Cmd} */ (cmds[j]);
    if (!cmd.groups.every((g, n) => at[n] === g)) continue;
    const move = moveOf(cmd, dir);
    if (move && "why" in move) return { dir: null, why: move.why };
    if (move && UNSURE_SEPS.has(cmd.before)) return unsure;
    if (move) [dir, moved] = [move.dir, true];
    if (moved && UNSURE_SEPS.has(cmd.sep)) return unsure;
  }
  return { dir, why: null };
}

// ── how many commits a command runs ──────────────────────────────────────────
const SHELL_WORDS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish", "eval"]);
const GIT_COMMIT_TEXT = /\bgit\b[\s\S]*?\bcommit\b/g;
/** @param {string} t */
const isGit = (t) => baseName(t.replace(/^`+/, "")) === "git";

/** Every `git … commit` written in these words (conservative: a mention counts too).
 * @param {Word[]} words */
const mentions = (words) =>
  words.reduce((n, w) => n + (w.text.match(GIT_COMMIT_TEXT)?.length ?? 0), 0);

/** Does the git at `g` run `commit`? Its global options are skipped by remote-write.js
 * `gitOptionKind`; past an option it does not know, any later `commit` word counts.
 * @param {Word[]} words @param {number} g */
function gitCommits(words, g) {
  let i = g + 1;
  for (; (words[i]?.text ?? "").startsWith("-"); i++) {
    const kind = gitOptionKind(words[i]?.text ?? "");
    if (kind === null) return words.slice(i + 1).some((w) => w.text === "commit");
    if (kind === "value") i++;
  }
  return words[i]?.text === "commit";
}

/** The commits one written command runs: its own `git … commit` (plus the commits its `$(…)` /
 * backtick words run first), or every `git … commit` written inside a shell's string or an
 * expansion. @param {Cmd} cmd */
function commandCommits(cmd) {
  const words = dropRedirections(cmd.words).words;
  const g = words.findIndex((w) => isGit(w.text));
  if (g !== -1 && gitCommits(words, g))
    return 1 + mentions(words.slice(g + 1).filter((w) => w.expand));
  const sh = cmd.words.findIndex((w) => SHELL_WORDS.has(baseName(w.text)));
  return mentions(cmd.words.filter((w, k) => w.expand || (sh !== -1 && k > sh)));
}

/** How many `git commit`s a command runs, conservatively: every one it runs, behind any prefix,
 * in a child shell, through a heredoc fed to a shell, and every `git … commit` written inside a
 * shell's `-c` string, an `eval` or an expansion (a mention counts too). The commands the reader
 * opened from a `-c` string, an `eval` or a `$(…)` / backtick word are counted through their
 * parent's words, once.
 * @param {string} command @returns {number} */
export function countCommits(command) {
  return lexCommands(command)
    .filter((c) => c.via !== "c" && c.via !== "eval" && c.via !== "subst")
    .reduce((n, c) => n + commandCommits(c), 0);
}

// ── GitHub issue references in a message ─────────────────────────────────────
/** A GitHub issue reference (GitHub Docs, "Autolinked references and URLs": `#26`, `GH-26`,
 * `owner/repo#26`), with a closing keyword before it when there is one ("Linking a pull request to
 * an issue": close[sd], fix(e[sd]), resolve[sd]). Rule: a reference counts only at an autolink
 * boundary, not after a letter, digit, `_`, `/`, `&`, `-` or `.` (so `page#3`, `C#7`, URL fragments
 * do not) and not before a word character (so `#1234ff` does not); after other punctuation is
 * UNVERIFIED and counts (stricter); an all-digit hex colour (`#123456`) is a reference and is refused. */
const ISSUE_LINK =
  /(?:\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+)?(?:(?<![\w/&.-])([\w.-]+\/[\w.-]+)?#(\d+)(?!\w)|\bgh-(\d+)\b)/gi;

/** Why a message of a project that names issues as `(issue N)` is refused: its first GitHub
 * reference that does not name `issuesRepo` (a bare `#N` or `GH-N` resolves in the code repo), or
 * null. issuekit commit asks it of the whole message it commits.
 * @param {string} text the whole message @param {string} issuesRepo `owner/name`, "" = unknown */
export function foreignIssueRefWhy(text, issuesRepo) {
  for (const m of text.matchAll(ISSUE_LINK)) {
    if (issuesRepo && m[1]?.toLowerCase() === issuesRepo.toLowerCase()) continue;
    const n = m[2] ?? m[3] ?? "N";
    return `the commit message has "${m[0]}", which GitHub links to an issue outside this project's issues repo; this project names issues as (issue N): write (issue ${n})`; // prettier-ignore
  }
  return null;
}
