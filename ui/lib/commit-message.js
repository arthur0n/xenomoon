/** Quote-aware reader of a `git commit` shell command (#5): how many commits it runs and which
 * issue the first one's subject cites. Replaces the sed reading in plugin/hooks/commit-parse.sh,
 * which ignored quotes. Pure; the lexer is commit-message.lex.js. Anything it cannot read for sure is "unreadable". */

import { dropRedirections, lexCommands } from "./commit-message.lex.js";
import { ISSUE_REF_PATTERN } from "./github-context.js";
import { GIT_VALUE_OPTS } from "./remote-write.js";

/** @typedef {import("./github-context.js").IssueRefForm} IssueRefForm */
/** @typedef {import("./commit-message.lex.js").Word} Word */
/** @typedef {import("./commit-message.lex.js").Seg} Seg */
/** `dirs`: the -C values of the commit's git; `dir`: the folder it runs in, relative to where the
 * command starts ("" = there), after every `cd` and -C; null when it cannot be read, `dirWhy` says why.
 * @typedef {{ commits: number, dirs: string[], dir: string | null, dirWhy: string | null }} CommitBase */
/** @typedef {CommitBase & ({ state: "issue", issue: number } | { state: "none" } | { state: "unreadable", why: string })} CommitRead */
/** @typedef {{ kind: "none" } | { kind: "commit", args: Word[], dirs: string[], why: string | null, count: number }} SegRead */

export { lexCommands, GIT_VALUE_OPTS };
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish", "eval"]);
const GIT_COMMIT_TEXT = /\bgit\b[\s\S]*?\bcommit\b/g;
/** A command word without its directory: `/usr/bin/git` → `git`. @param {string} t */
export const baseName = (t) => t.slice(t.lastIndexOf("/") + 1);
/** @param {string} t */
const isGit = (t) => baseName(t.replace(/^`+/, "")) === "git";

/** The `git … commit` of a segment: index of git, of commit (-1 when the subcommand is not
 * commit), and whether every global option is `-C`/`-c` with a value.
 * @param {Word[]} words @param {number} g */
function gitSubcommand(words, g) {
  let i = g + 1;
  let plain = true;
  for (; (words[i]?.text ?? "").startsWith("-"); i++) {
    const t = words[i]?.text ?? "";
    if (t !== "-C" && t !== "-c") plain = false;
    if (GIT_VALUE_OPTS.has(t)) i++;
  }
  return { at: words[i]?.text === "commit" ? i : -1, plain };
}

/** A commit hidden from the plain form: behind a prefix (env, sudo, xargs, an assignment...),
 * in a subshell or group, after other git options, or inside a shell string / expansion. Inside
 * a string every `git … commit` occurrence counts (conservative: a mention counts too).
 * @param {Word[]} words @param {boolean} grouped @returns {{ why: string, count: number } | null} */
function hiddenCommit(words, grouped) {
  const g = words.findIndex((w) => isGit(w.text));
  if (g !== -1 && gitSubcommand(words, g).at !== -1) {
    if (grouped) return { why: "git commit inside a subshell or substitution", count: 1 };
    return { why: `git commit behind \`${words[0]?.text ?? ""}\``, count: 1 };
  }
  const sh = words.findIndex((w) => SHELLS.has(baseName(w.text)));
  const count = gitCommitMentions(words.filter((w, k) => w.expand || (sh !== -1 && k > sh)));
  return count ? { why: "git commit inside a shell string or expansion", count } : null;
}

/** Every `git … commit` written in these words (conservative: a mention counts too).
 * @param {Word[]} words */
function gitCommitMentions(words) {
  return words.reduce((n, w) => n + (w.text.match(GIT_COMMIT_TEXT)?.length ?? 0), 0);
}

/** Commits a plain commit's own words run through `$(…)` or backticks (Codex Q1): the inner
 * commit runs before the outer one, so the line runs more than one. @param {Word[]} words */
function expansionCommits(words) {
  return gitCommitMentions(words.filter((w) => w.expand));
}

/** Why the git options before `commit` make the reading unsafe, or null.
 * @param {Word[]} pre the words from git's first option to just before commit */
function globalOptsWhy(pre) {
  if (pre.some((w) => w.expand || w.unclosed)) return "shell expansion in the git options";
  const cfg = pre.find(
    (w, k) => pre[k - 1]?.text === "-c" && /^(commit\.cleanup|core\.commentchar)=/i.test(w.text),
  );
  return cfg ? `-c ${cfg.text} changes how the message is cleaned` : null;
}

/** One segment: not a commit, a plain `[rtk] git [-C p | -c k=v]* commit` (its args and -C
 * dirs), or a hidden commit (counted, unreadable). @param {Seg} seg @returns {SegRead} */
function readSegment(seg) {
  const { words, why: redirWhy } = dropRedirections(seg.words);
  const g = words[0]?.text === "rtk" ? 1 : 0;
  const sub = isGit(words[g]?.text ?? "") && !seg.grouped ? gitSubcommand(words, g) : null;
  if (!sub || sub.at === -1 || !sub.plain || words[g]?.text.startsWith("`")) {
    const hidden = hiddenCommit(seg.words, seg.grouped);
    return hidden ? { kind: "commit", args: [], dirs: [], ...hidden } : { kind: "none" };
  }
  const pre = words.slice(g + 1, sub.at);
  const dirs = pre.filter((_, k) => pre[k - 1]?.text === "-C").map((w) => w.text);
  const args = words.slice(sub.at + 1);
  return {
    kind: "commit",
    args,
    dirs,
    why: redirWhy ?? globalOptsWhy(pre),
    count: 1 + expansionCommits(words.slice(g + 1)),
  };
}

const LONG_OK = new Set([
  "--all",
  "--quiet",
  "--signoff",
  "--no-verify",
  "--allow-empty",
  "--amend",
  "--verbose",
]);
const SHORT_OK = new Set(["a", "q", "s", "n", "v"]);

/** @typedef {{ msgs: string[], why: string | null, i: number }} ArgState */

/** A long option at `st.i`. @param {Word[]} args @param {ArgState} st @param {string} t */
function readLong(args, st, t) {
  if (t.startsWith("--message=")) st.msgs.push(t.slice("--message=".length));
  else if (t === "--message") {
    st.i++;
    if (args[st.i]) st.msgs.push(args[st.i]?.text ?? "");
    else st.why = "--message has no value";
  } else if (!LONG_OK.has(t)) st.why = `option ${t} is not on the allowlist`;
}
/** Combined short flags at `st.i`; `m` takes the rest of the word or the next word.
 * @param {Word[]} args @param {ArgState} st @param {string} t */
function readShort(args, st, t) {
  for (let k = 1; k < t.length; k++) {
    const f = t[k] ?? "";
    if (f === "m") {
      if (k + 1 < t.length) st.msgs.push(t.slice(k + 1));
      else if (args[st.i + 1]) st.msgs.push(args[++st.i]?.text ?? "");
      else st.why = "-m has no value";
      return;
    }
    if (!SHORT_OK.has(f)) {
      st.why = `option -${f} is not on the allowlist`;
      return;
    }
  }
}
/** The -m values of a commit's arguments, or why they cannot be read.
 * @param {Word[]} args @returns {{ msgs: string[], why: string | null }} */
export function readMessages(args) {
  const bad = args.find((w) => w.expand || w.unclosed);
  if (bad)
    return { msgs: [], why: bad.unclosed ? "unclosed quote" : "shell expansion ($ or backtick)" };
  /** @type {ArgState} */
  const st = { msgs: [], why: null, i: 0 };
  for (; st.i < args.length && !st.why; st.i++) {
    const t = args[st.i]?.text ?? "";
    if (t === "--") break;
    if (t.startsWith("--")) readLong(args, st, t);
    else if (t.startsWith("-") && t.length > 1) readShort(args, st, t);
  }
  if (!st.why && !st.msgs.length) st.why = "no -m message";
  return { msgs: st.msgs, why: st.why };
}

/** A line git's cleanup treats as blank: only space, tab and CR. Probed on git 2.51.2,
 * `printf 'x\n<c>\ny\n' | git stripspace`: space, \t and \r lines became empty; \v, \f, U+00A0
 * and U+2003 lines were kept as content. */
const BLANK_LINE = /^[ \t\r]*$/;
/** The subject git records from the -m values: they join as paragraphs, and the default cleanup
 * for -m ("whitespace", `git help commit`, --cleanup) drops leading blank lines, so it is the
 * first non-blank line. @param {string[]} msgs */
function subjectOf(msgs) {
  return (
    msgs
      .join("\n")
      .split("\n")
      .find((l) => !BLANK_LINE.test(l)) ?? ""
  );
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

/** How one segment moves the shell's folder: not at all (null), to a folder, or unreadably.
 * @param {Seg} seg @param {string} from @returns {{ dir: string } | { why: string } | null} */
function moveOf(seg, from) {
  const all = dropRedirections(seg.words).words;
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

/** The folder segment `k` runs in, relative to where the command starts ("" = there): every earlier
 * `cd` in its own shell (the same subshell or one around it) applies, a `cd` in a closed subshell does
 * not. A move the reader cannot follow (an expansion, pushd/popd, a `cd` in a pipe or behind `||` /
 * `&`) gives `dir: null` and why. Callers with a lexed command can use it for any segment.
 * @param {Seg[]} segs @param {number} k @returns {{ dir: string, why: null } | { dir: null, why: string }} */
export function folderAt(segs, k) {
  const at = segs[k]?.groups ?? [];
  const unsure = { dir: null, why: "a cd is joined by |, || or &, so it may not apply" };
  let dir = "";
  let moved = false;
  for (let j = 0; j < k; j++) {
    const seg = /** @type {Seg} */ (segs[j]);
    if (!seg.groups.every((g, n) => at[n] === g)) continue;
    const move = moveOf(seg, dir);
    if (move && "why" in move) return { dir: null, why: move.why };
    if (move && UNSURE_SEPS.has(segs[j - 1]?.sep ?? "")) return unsure;
    if (move) [dir, moved] = [move.dir, true];
    if (moved && UNSURE_SEPS.has(seg.sep)) return unsure;
  }
  return { dir, why: null };
}

/** A GitHub issue reference (GitHub Docs, "Autolinked references and URLs": `#26`, `GH-26`,
 * `owner/repo#26`), with a closing keyword before it when there is one ("Linking a pull request to
 * an issue": close[sd], fix(e[sd]), resolve[sd]). Rule: a reference counts only at an autolink
 * boundary, not after a letter, digit, `_`, `/`, `&`, `-` or `.` (so `page#3`, `C#7`, URL fragments
 * do not) and not before a word character (so `#1234ff` does not); after other punctuation is
 * UNVERIFIED and counts (stricter); an all-digit hex colour (`#123456`) is a reference and is refused. */
const ISSUE_LINK =
  /(?:\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+)?(?:(?<![\w/&.-])([\w.-]+\/[\w.-]+)?#(\d+)(?!\w)|\bgh-(\d+)\b)/gi;

/** Why a `words`-form message is refused: its first GitHub reference that does not name
 * `issuesRepo` (a bare `#N` or `GH-N` resolves in the code repo), or null.
 * @param {string} text the whole message @param {string} issuesRepo `owner/name`, "" = unknown */
function codeRepoRefWhy(text, issuesRepo) {
  for (const m of text.matchAll(ISSUE_LINK)) {
    if (issuesRepo && m[1]?.toLowerCase() === issuesRepo.toLowerCase()) continue;
    const n = m[2] ?? m[3] ?? "N";
    return `the commit message has "${m[0]}", which GitHub links to an issue outside this project's issues repo; this project names issues as (issue N): write (issue ${n})`; // prettier-ignore
  }
  return null;
}

/** The issue a subject cites in `form` (github-context.js `issueRefForm`). In `words` form the
 * WHOLE message (`msgs`, every -m) is refused when it holds a GitHub reference outside
 * `issuesRepo` (codeRepoRefWhy), also beside `(issue N)`. In `hash` form `(issue N)` is simply no
 * issue, and `(#N)` beside it is read. @param {string} subject @param {IssueRefForm} form
 * @param {string[]} msgs @param {string} issuesRepo
 * @returns {{ issue: number } | { why: string } | null} */
function citedIssue(subject, form, msgs, issuesRepo) {
  const why = form === "words" ? codeRepoRefWhy(msgs.join("\n"), issuesRepo) : null;
  if (why) return { why };
  const m = ISSUE_REF_PATTERN[form].exec(subject);
  return m ? { issue: Number(m[1]) } : null;
}

/** How many commits the command runs, the -C dirs of the first, the folder it runs in, and the
 * issue cited by its subject in `opts.form` (default `hash`; `opts.issuesRepo` is the `words`
 * form's issues repo). A commit the reader cannot account for is counted and makes the reading
 * unreadable. The reader sees only `-m`/`--message` text: `-F`/`--file`, `-C`/`-c`, `--no-edit`,
 * `--amend` without -m and any other option are unreadable, so no message is judged unseen.
 * @param {string} command @param {{ form?: IssueRefForm, issuesRepo?: string }} [opts] @returns {CommitRead} */
export function readCommit(command, opts = {}) {
  const segs = lexCommands(command);
  const all = segs.map(readSegment);
  const reads = all.filter((r) => r.kind === "commit");
  const commits = reads.reduce((n, r) => n + (r.kind === "commit" ? r.count : 0), 0);
  const first = reads[0];
  if (first?.kind !== "commit") return { commits, dirs: [], dir: "", dirWhy: null, state: "none" };
  const where = folderAt(segs, all.indexOf(first));
  const dir = where.dir === null ? null : first.dirs.reduce(joinDir, where.dir);
  const base = { commits, dirs: first.dirs, dir, dirWhy: where.why };
  const bad = reads.find((r) => r.why);
  if (bad?.why) return { ...base, state: "unreadable", why: bad.why };
  const { msgs, why } = readMessages(first.args);
  if (why) return { ...base, state: "unreadable", why };
  const subject = subjectOf(msgs);
  if (/^\s*#/.test(subject))
    return {
      ...base,
      state: "unreadable",
      why: "subject starts with # (a comment under commit.cleanup=strip)",
    };
  const cited = citedIssue(subject, opts.form ?? "hash", msgs, opts.issuesRepo ?? "");
  if (!cited) return { ...base, state: "none" };
  return "why" in cited
    ? { ...base, state: "unreadable", why: cited.why }
    : { ...base, state: "issue", issue: cited.issue };
}
