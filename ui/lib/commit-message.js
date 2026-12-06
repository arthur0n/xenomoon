/** Quote-aware reader of a `git commit` shell command (#5): how many commits it runs and which
 * issue the first one's subject cites. Replaces the sed reading in plugin/hooks/commit-parse.sh,
 * which ignored quotes. Pure; the lexer is commit-message.lex.js. Anything it cannot read for sure is "unreadable". */

import { dropRedirections, lexCommands } from "./commit-message.lex.js";

/** @typedef {import("./commit-message.lex.js").Word} Word */
/** @typedef {import("./commit-message.lex.js").Seg} Seg */
/** @typedef {{ commits: number, dirs: string[], state: "issue", issue: number } | { commits: number, dirs: string[], state: "none" } | { commits: number, dirs: string[], state: "unreadable", why: string }} CommitRead */
/** @typedef {{ kind: "none" } | { kind: "commit", args: Word[], dirs: string[], why: string | null, count: number }} SegRead */

export { lexCommands };

/** Git global options that take the next word as their value. */
const GIT_VALUE_OPTS = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env",
]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish", "eval"]);
const GIT_COMMIT_TEXT = /\bgit\b[\s\S]*?\bcommit\b/g;
/** @param {string} t */
const isGit = (t) => {
  const bare = t.replace(/^`+/, "");
  return bare.slice(bare.lastIndexOf("/") + 1) === "git";
};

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
  const sh = words.findIndex((w) => SHELLS.has(w.text.slice(w.text.lastIndexOf("/") + 1)));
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

/** How many commits the command runs, the -C dirs of the first, and the issue cited by its
 * subject. A commit the reader cannot account for is counted and makes the reading unreadable.
 * @param {string} command @returns {CommitRead} */
export function readCommit(command) {
  const reads = lexCommands(command)
    .map(readSegment)
    .filter((r) => r.kind === "commit");
  const commits = reads.reduce((n, r) => n + (r.kind === "commit" ? r.count : 0), 0);
  const first = reads[0];
  if (!first) return { commits, dirs: [], state: "none" };
  const dirs = first.dirs;
  const bad = reads.find((r) => r.why);
  if (bad?.why) return { commits, dirs, state: "unreadable", why: bad.why };
  const { msgs, why } = readMessages(first.args);
  if (why) return { commits, dirs, state: "unreadable", why };
  const subject = subjectOf(msgs);
  if (/^\s*#/.test(subject))
    return {
      commits,
      dirs,
      state: "unreadable",
      why: "subject starts with # (a comment under commit.cleanup=strip)",
    };
  const m = /\(#(\d+)\)/.exec(subject);
  return m
    ? { commits, dirs, state: "issue", issue: Number(m[1]) }
    : { commits, dirs, state: "none" };
}
