/** Which git commands the identity guard (#140) judges: the ones that create a commit, the ones
 * that run other commands it cannot read, and how an alias expands. Pure; git-identity.js drives it.
 * Sources: `git help <verb>` and `git --list-cmds=builtins` on git 2.51.2. */

/** @typedef {import("./commit-message.lex.js").Word} Word */
/** @typedef {import("./git-identity.js").FolderFacts} FolderFacts */

/** git's builtin commands (`git --list-cmds=builtins`, git 2.51.2), minus the deprecated ones an
 * alias may still hide (`whatchanged`, `pack-redundant`). An alias that hides any of these is
 * ignored (`git help config`, alias.*), so a builtin verb is read as itself and no alias is looked up. */
export const BUILTINS = new Set("add am annotate apply archive backfill bisect blame branch bugreport bundle cat-file check-attr check-ignore check-mailmap check-ref-format checkout checkout--worker checkout-index cherry cherry-pick clean clone column commit commit-graph commit-tree config count-objects credential credential-cache credential-cache--daemon credential-store describe diagnose diff diff-files diff-index diff-pairs diff-tree difftool fast-export fast-import fetch fetch-pack fmt-merge-msg for-each-ref for-each-repo format-patch fsck fsck-objects fsmonitor--daemon gc get-tar-commit-id grep hash-object help hook index-pack init init-db interpret-trailers log ls-files ls-remote ls-tree mailinfo mailsplit maintenance merge merge-base merge-file merge-index merge-ours merge-recursive merge-recursive-ours merge-recursive-theirs merge-subtree merge-tree mktag mktree multi-pack-index mv name-rev notes pack-objects pack-refs patch-id pickaxe prune prune-packed pull push range-diff read-tree rebase receive-pack reflog refs remote remote-ext remote-fd repack replace replay rerere reset restore rev-list rev-parse revert rm send-pack shortlog show show-branch show-index show-ref sparse-checkout stage stash status stripspace submodule--helper switch symbolic-ref tag unpack-file unpack-objects update-index update-ref update-server-info upload-archive upload-archive--writer upload-pack var verify-commit verify-pack verify-tag version worktree write-tree".split(" ")); // prettier-ignore

/** Every git verb that can create a commit, and whose identity it records (`git help <verb>`):
 * "own" — a new commit authored and committed by the configured identity; "kept" — commits that
 * keep their original author, the committer is the configured identity; a sentence — the
 * identities come from somewhere this check cannot read. `commit` itself is read with its options. */
export const COMMIT_VERBS = Object.freeze({
  commit: "own",
  merge: "own",
  pull: "own",
  revert: "own",
  stash: "own",
  "commit-tree": "own",
  notes: "own",
  "cherry-pick": "kept",
  am: "kept",
  rebase: "kept",
  replay: "kept",
  "fast-import": "git fast-import takes each commit's identity from its input",
  "filter-branch": "git filter-branch rewrites commits with filters this check cannot read",
});
/** Subcommands of `stash` / `notes` that create no commit (`git help stash`, `git help notes`). */
const NO_COMMIT_SUBS = {
  stash: new Set(["list", "show", "drop", "pop", "apply", "clear", "branch", "store"]),
  notes: new Set(["list", "show", "get-ref"]),
};

/** The verb's first word that is not an option. @param {string[]} rest */
function subOf(rest) {
  return rest.find((t) => !t.startsWith("-")) ?? "";
}

/** The subcommand `git stash` / `git notes` runs (`git help stash`, `git help notes`, git 2.51.2).
 * stash: the subcommand is the FIRST word or nothing — "git stash [push [-p …] [(-m | --message)
 * <message>] …]", and "Calling git stash without any arguments is equivalent to git stash push";
 * probed: `git stash -m list` and `git stash --message=list` made a stash named "list". notes: only
 * `--ref <notes-ref>` may come before it ("git notes [list [<object>]]" — none is `list`); any other
 * leading option gives "" (read as a commit). @param {"stash" | "notes"} verb @param {string[]} rest */
function stashOrNotesSub(verb, rest) {
  const first = rest[0] ?? "";
  if (verb === "stash") return !first || first.startsWith("-") ? "push" : first;
  let i = 0;
  while (/^--ref(=|$)/.test(rest[i] ?? "")) i += rest[i] === "--ref" ? 2 : 1;
  const t = rest[i] ?? "list";
  return t.startsWith("-") ? "" : t;
}

/** How `git <verb> <rest>` creates commits: null (it does not), "own", "kept", or why it cannot be
 * read. @param {string} verb @param {string[]} rest @returns {null | "own" | "kept" | { why: string }} */
export function commitKind(verb, rest) {
  if (!Object.hasOwn(COMMIT_VERBS, verb)) return null;
  const kind = COMMIT_VERBS[/** @type {keyof typeof COMMIT_VERBS} */ (verb)];
  if (verb === "stash" || verb === "notes") {
    if (NO_COMMIT_SUBS[verb].has(stashOrNotesSub(verb, rest))) return null;
  }
  return kind === "own" || kind === "kept" ? kind : { why: kind };
}

/** Why `git <verb> <rest>` runs other commands this check cannot read, or null: `for-each-repo`,
 * `submodule foreach`, `bisect run`, and a `rebase` with `--exec`/`-x` or an interactive todo list
 * (its editor may add exec lines). @param {string} verb @param {string[]} rest */
export function runsCommandsWhy(verb, rest) {
  const sub = subOf(rest);
  if (
    verb === "for-each-repo" ||
    (verb === "submodule" && sub === "foreach") ||
    (verb === "bisect" && sub === "run")
  )
    // prettier-ignore
    return `git ${verb} runs other commands this check cannot read`;
  const rebaseRuns = (/** @type {string} */ t) =>
    /^--(exec|interactive)(=|$)/.test(t) || /^-[fmnqvrk]*[xi]/.test(t);
  if (verb === "rebase" && rest.some(rebaseRuns))
    return "git rebase --exec or --interactive runs commands this check cannot read";
  return null;
}

/** A word made from config text, not from the command line. @param {string} text @returns {Word} */
const word = (text) => ({ text, expand: false, unclosed: false });
/** @param {string} t */
const quote = (t) => `'${t.replace(/'/g, `'\\''`)}'`;

/** The git command `git <sub> <rest>` runs once its aliases are expanded (`git help config`,
 * alias.*: a builtin is never an alias; an alias may name another alias): the verb and words, a
 * shell script for an alias starting with `!` (to be read as a command, with the arguments
 * appended), or why it cannot be read. `aliasesOf(...)` gives the folder's aliases or why not.
 * @param {string} sub @param {Word[]} rest @param {() => Record<string, string> | { why: string }} aliasesOf
 * @returns {{ sub: string, rest: Word[] } | { script: string } | { why: string }} */
export function expandAlias(sub, rest, aliasesOf) {
  let [verb, words] = [sub, rest];
  for (let depth = 0; depth < 10; depth++) {
    if (!verb || BUILTINS.has(verb)) return { sub: verb, rest: words };
    const all = aliasesOf();
    if ("why" in all) return { why: `git ${verb} may be an alias, and ${all.why}` };
    const value = Object.hasOwn(all, verb.toLowerCase()) ? all[verb.toLowerCase()] : undefined;
    if (value === undefined) return { sub: verb, rest: words };
    const v = value.trim();
    if (v.startsWith("!"))
      return { script: [v.slice(1), ...words.map((w) => quote(w.text))].join(" ") };
    const parts = v.split(/\s+/).filter(Boolean);
    if (/["'\\]/.test(v) || !parts[0] || parts[0].startsWith("-"))
      return { why: `the alias git ${verb} = ${v} is written in a form this check cannot read` };
    [verb, words] = [parts[0], [...parts.slice(1).map(word), ...words]];
  }
  return { why: `the alias git ${sub} expands into further aliases ten times` };
}
