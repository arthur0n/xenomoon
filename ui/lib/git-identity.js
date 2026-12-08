/** Git identity guard (#140): refuses a `git commit` whose author or committer email is not the
 * project's, and a `git push` the project keeps for its owner or that leaves for anything but an
 * HTTPS GitHub address. Pure: the caller passes the environment and, per folder, git's config facts. */

import { baseName, lexCommands } from "./shell-read.js";
import { countCommits, dropRedirections, folderAt, joinDir } from "./shell-read.cmd.js";
import { changesRemotes, configVar, configVarWhy, credentialConfigWhy, hiddenAct, OWNER_PUSH, pushWhy, readPush, READ_VARS, SHELLS } from "./git-identity.push.js"; // prettier-ignore
import { commitKind, expandAlias, runsCommandsWhy } from "./git-identity.verbs.js";
import { gitOptionKind, isOwnerOnlyGhWrite, isPushVerb } from "./remote-write.js";

/** @typedef {import("./shell-read.js").Word} Word */
/** @typedef {import("./git-identity.push.js").PushRemote} PushRemote */
/** @typedef {import("./git-identity.push.js").PushRead} PushRead */
/** @typedef {{ decision: "allow" | "deny", reason: string }} IdentityDecision */
/** The part of the project's GitHub settings this check reads. @typedef {{ commitEmail: string }} GithubIdentity */
/** What git's config says in one folder: the emails ("" = unset), the remotes, the remote a bare
 * `git push` uses (null = unknown), the aliases (absent = none) and the first `http.*extraheader` key
 * set in any scope (absent or null = none). @typedef {{ email: { user: string, author: string, committer: string },
 *   remotes: Record<string, PushRemote>, defaultRemote: string | null, aliases?: Record<string, string>, extraHeader?: string | null }} FolderFacts */
/** The facts of a folder relative to where the command starts ("" = there), or why there are none.
 * @typedef {(dir: string) => FolderFacts | { why: string }} FactsAt */
/** @typedef {{ email: string, source: string }} Found */
/** @typedef {{ author: Found | "kept", committer: Found } | { why: string }} CommitId */
/** A variable as the command leaves it: a value, unset (null), or unknown (AMBIG). */
/** @type {unique symbol} */
const AMBIG = Symbol("ambiguous");
/** @typedef {Map<string, string | null | typeof AMBIG>} Vars */
/** `dirs`: every folder a commit or push runs in; `lost`: why later folders are unknown, or null;
 * `unread`: why a git command cannot be read (each denies a commit or push check); `gh`: the words
 * of each gh call, or why they cannot be read; `aliasChanged`: a git alias was configured earlier.
 * @typedef {{ env: Record<string, string | undefined>, at: FactsAt, vars: Vars, configChanged: boolean, commits: CommitId[], pushes: PushRead[], dirs: Set<string>, lost: string | null, remotesChanged: boolean, unread: string[], gh: Array<string[] | { why: string }>, aliasChanged: boolean }} Scan */
/** @typedef {{ author: Word | null, amend: boolean, reset: boolean, reuse: boolean, why: string | null }} CommitArgs */
/** @typedef {{ dir: string } | { why: string }} Where */

const ASSIGN = /^([A-Za-z_]\w*)=([\s\S]*)$/;
const PREFIXES = new Set(["rtk", "proxy", "command", "exec", "nohup", "time", "builtin"]);
const EXPORTS = new Set(["export", "declare", "typeset", "readonly", "local"]);
const MOVE_WORDS = new Set(["cd", "pushd", "popd"]);
const IDENTITY_KEYS = new Set(["user.email", "author.email", "committer.email"]);
const LONG_WITH_VALUE = new Set([
  "--message",
  "--file",
  "--template",
  "--author",
  "--date",
  "--reuse-message",
  "--reedit-message",
  "--fixup",
  "--squash",
  "--cleanup",
  "--trailer",
  "--pathspec-from-file",
]);
const IDENTITY_LONG = [
  "--author",
  "--amend",
  "--reset-author",
  "--reuse-message",
  "--reedit-message",
];
/** @param {string} e */
const norm = (e) => e.trim().toLowerCase();

/** @param {Word | undefined} w @returns {{ name: string, value: string | typeof AMBIG } | null} */
function assignOf(w) {
  const m = w ? ASSIGN.exec(w.text) : null;
  if (!w || !m) return null;
  return { name: m[1] ?? "", value: w.expand || w.unclosed ? AMBIG : (m[2] ?? "") };
}

/** Assignments that outlive their segment (`X=v`, `export X=v`, `unset X`). Inside a subshell the
 * lexer cannot say where it ends, so the value becomes unknown.
 * @param {Scan} scan @param {Word[]} words @param {boolean} grouped @param {boolean} unset */
function persist(scan, words, grouped, unset) {
  for (const w of words) {
    const a = assignOf(w);
    const name = a?.name ?? (unset ? w.text : "");
    if (!READ_VARS.has(name) && !configVar(name)) continue;
    scan.vars.set(name, grouped ? AMBIG : a ? a.value : null);
  }
}

/** The value of a variable for this commit, or why it cannot be known.
 * @param {Scan} scan @param {Vars} local @param {string} name
 * @returns {{ why: string } | { value: string | null }} */
function varOf(scan, local, name) {
  const v = local.has(name)
    ? local.get(name)
    : scan.vars.has(name)
      ? scan.vars.get(name)
      : scan.env[name];
  if (v === AMBIG) return { why: `${name} is set in a way this check cannot follow` };
  return { value: v ?? null };
}

/** `-c key=value` on the git command line. @param {Word | undefined} w @param {Map<string, string>} cfg */
function configOpt(w, cfg) {
  if (!w) return "-c has no value";
  if (w.expand || w.unclosed) return "a -c value uses a shell expansion";
  const eq = w.text.indexOf("=");
  const key = (eq === -1 ? w.text : w.text.slice(0, eq)).toLowerCase();
  if (/^include(if\..*)?\.path$/.test(key)) return `-c ${key} loads another config file`;
  const cred = credentialConfigWhy(w.text);
  if (cred) return cred;
  if (IDENTITY_KEYS.has(key)) cfg.set(key, eq === -1 ? "true" : w.text.slice(eq + 1));
  return null;
}

/** A long commit option. @param {CommitArgs} st @param {string} name @param {Word | null | undefined} value */
function longFlag(st, name, value) {
  if (name === "--author") {
    if (!value || value.expand || value.unclosed) st.why = "the --author value cannot be read";
    else st.author = value;
  } else if (name === "--amend") st.amend = true;
  else if (name === "--reset-author") st.reset = true;
  else if (name === "--reuse-message" || name === "--reedit-message") st.reuse = true;
  else if (name.length > 2 && IDENTITY_LONG.some((o) => o.startsWith(name)))
    st.why = `${name} is an abbreviated option; write it in full`;
}

/** Combined short flags; returns 1 when the last one takes the next word.
 * @param {CommitArgs} st @param {string} t */
function shortFlags(st, t) {
  for (let k = 1; k < t.length; k++) {
    const f = t[k] ?? "";
    if (f === "C" || f === "c") st.reuse = true;
    if ("mFtCc".includes(f)) return k + 1 < t.length ? 0 : 1;
  }
  return 0;
}

/** What a commit's own arguments say about its author. @param {Word[]} args @returns {CommitArgs} */
function readArgs(args) {
  /** @type {CommitArgs} */
  const st = { author: null, amend: false, reset: false, reuse: false, why: null };
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    const t = w?.text ?? "";
    if (!w || t === "--") break;
    const eq = t.indexOf("=");
    if (t.startsWith("--")) {
      const name = eq === -1 ? t : t.slice(0, eq);
      const value =
        eq !== -1 ? { ...w, text: t.slice(eq + 1) } : LONG_WITH_VALUE.has(name) ? args[++i] : null;
      longFlag(st, name, value);
    } else if (t.startsWith("-") && t.length > 1) i += shortFlags(st, t);
  }
  return st;
}

/** The email git falls back to: `-c user.email`, the configured user.email, then $EMAIL.
 * @param {Scan} scan @param {Vars} local @param {Map<string, string>} cfg @param {FolderFacts["email"]} conf
 * @returns {Found | { why: string }} */
function baseEmail(scan, local, cfg, conf) {
  const c = cfg.get("user.email");
  if (c !== undefined) return { email: c, source: "-c user.email on the git command" };
  if (conf.user.trim())
    return { email: conf.user.trim(), source: "user.email in this repo's git config" };
  const e = varOf(scan, local, "EMAIL");
  if ("why" in e) return e;
  if (e.value !== null) return { email: e.value, source: "the EMAIL variable" };
  return { why: "git has no email set, so it would guess one from the system" };
}

/** One role's email: the variable, `-c <role>.email`, the configured `<role>.email` (it beats any
 * user.email, `git help config` user.email), then the fallback.
 * @param {Scan} scan @param {Vars} local @param {Map<string, string>} cfg @param {"author" | "committer"} role
 * @param {Where} where @returns {Found | { why: string }} */
function roleEmail(scan, local, cfg, role, where) {
  const name = `GIT_${role.toUpperCase()}_EMAIL`;
  const v = varOf(scan, local, name);
  if ("why" in v) return v;
  if (v.value !== null) return { email: v.value, source: `the ${name} variable` };
  const c = cfg.get(`${role}.email`);
  if (c !== undefined) return { email: c, source: `-c ${role}.email on the git command` };
  if (scan.configChanged)
    return { why: "the command changes git's identity config before it commits" };
  if ("why" in where) return where;
  const facts = scan.at(where.dir);
  if ("why" in facts) return facts;
  const own = facts.email[role].trim();
  if (own) return { email: own, source: `${role}.email in this repo's git config` };
  return baseEmail(scan, local, cfg, facts.email);
}

/** The author git records: --author, kept by --amend, or the variable/config chain.
 * @param {Scan} scan @param {Vars} local @param {Map<string, string>} cfg @param {CommitArgs} st
 * @param {Where} where @returns {Found | "kept" | { why: string }} */
function authorEmail(scan, local, cfg, st, where) {
  if (st.author) {
    const m = /<([^>]*)>/.exec(st.author.text);
    if (!m) return { why: "--author without <email> copies the author of an existing commit" };
    return { email: m[1] ?? "", source: "--author on the git commit" };
  }
  if (st.reuse && !st.reset)
    return { why: "-C/-c copies the author of an existing commit; add --reset-author" };
  if (st.amend && !st.reset) return "kept";
  return roleEmail(scan, local, cfg, "author", where);
}

/** The folder after git's `-C <path>` (`git help git`: relative to the one before). @param {Where} where @param {Word | undefined} w
 * @returns {Where} */
function minusC(where, w) {
  if (!w || w.expand || w.unclosed) return { why: "a git -C value cannot be read" };
  return "why" in where ? where : { dir: joinDir(where.dir, w.text) };
}

/** Why a git config entry given on the command line (`-c` / `--config-env` value) makes the git
 * command unreadable, or null: an alias defined there, or a value that cannot be read.
 * @param {Word | undefined} w @param {string} opt */
function aliasOptWhy(w, opt) {
  if (!w || w.expand || w.unclosed) return `a git ${opt} value cannot be read`;
  return /^alias\./i.test(w.text) ? `${opt} ${w.text.split("=")[0]} defines a git alias` : null;
}

/** @typedef {{ cfg: Map<string, string>, why: string | null, fatal: string | null, where: Where }} OptState */

/** One global option at `i`; returns the index of the last word it used.
 * @param {OptState} st @param {Word[]} words @param {number} i */
function gitOption(st, words, i) {
  const t = words[i]?.text ?? "";
  const kind = gitOptionKind(t);
  const value = kind === "value" ? words[i + 1] : undefined;
  if (!kind)
    st.fatal = `could not read which git command this is (${t} is not a git option this check knows)`; // prettier-ignore
  else if (t === "-c") {
    st.fatal = aliasOptWhy(value, "-c");
    st.why = configOpt(value, st.cfg) ?? st.why;
  } else if (t.startsWith("--config-env")) {
    const attached = { .../** @type {Word} */ (words[i]), text: t.slice(t.indexOf("=") + 1) };
    st.fatal = aliasOptWhy(kind === "value" ? value : attached, "--config-env");
    st.why = "--config-env sets git config from a variable";
  } else if (t === "-C") st.where = minusC(st.where, value);
  else if (/^--(git-dir|work-tree)(=|$)/.test(t))
    st.where = { why: `${t.split("=")[0]} points git at another repository` };
  return kind === "value" ? i + 1 : i;
}

/** git's global options: the -c identity config, the folder after -C, why a commit cannot be read
 * (`why`), why no git command can be (`fatal`: an option git's docs do not list, an alias set on
 * the line), the option words (`opts`). `vars`: the config variables set earlier in the line.
 * @param {Word[]} words @param {Vars} local @param {Where} base @param {Vars} vars */
function gitOptions(words, local, base, vars) {
  /** @type {OptState} */
  const st = { cfg: new Map(), why: configVarWhy(local, vars), fatal: null, where: base };
  let i = 1;
  for (; !st.fatal && (words[i]?.text ?? "").startsWith("-"); i++) i = gitOption(st, words, i);
  return { ...st, opts: words.slice(1, i), sub: words[i]?.text ?? "", rest: words.slice(i + 1) };
}

/** The aliases of the folder `where`, or why they cannot be read. @param {Scan} scan @param {Where} where
 * @returns {Record<string, string> | { why: string }} */
function aliasesAt(scan, where) {
  if ("why" in where) return { why: where.why };
  const facts = scan.at(where.dir);
  return "why" in facts ? { why: facts.why } : (facts.aliases ?? {});
}

/** A git segment's options and its verb after alias expansion, or null when it is recorded as
 * unread or read as a shell alias's script. @param {Scan} scan @param {Vars} local @param {Word[]} words @param {Where} base */
function resolveGit(scan, local, words, base) {
  const g = gitOptions(words, local, base, scan.vars);
  const bad = scan.aliasChanged ? "the command sets a git alias, then runs git" : g.fatal;
  const v = bad ? { why: bad } : expandAlias(g.sub, g.rest, () => aliasesAt(scan, g.where));
  if ("why" in v) scan.unread.push(v.why);
  else if ("script" in v) aliasScript(scan, local, g, v.script);
  else return { g, sub: v.sub, rest: v.rest };
  return null;
}

/** A shell (`!`) alias's script, read with the outer line's variables, its own `X=v` included. git
 * passes its `-c` / `--config-env` options on to the script's git commands (probed on git 2.51.2:
 * `git -c user.email=o who` with `who = !git config user.email` prints o); this check does not carry
 * them in, so such an option makes the line unread. @param {Scan} scan @param {Vars} local
 * @param {{ opts: Word[], where: Where }} g @param {string} script */
function aliasScript(scan, local, g, script) {
  if (g.opts.some((w) => w.text === "-c" || w.text.startsWith("--config-env")))
    scan.unread.push("a git alias runs a shell command, and the -c / --config-env options before it would reach its git commands"); // prettier-ignore
  else scanInner(scan, local, script, g.where);
}

/** What a `git config` / `git remote` changes for the rest of the line: the identity keys, an
 * alias, the remotes or credentials. @param {Scan} scan @param {string} sub @param {Word[]} rest */
function noteConfig(scan, sub, rest) {
  const setsKey = rest.some((w) => IDENTITY_KEYS.has(w.text.toLowerCase()));
  if (sub === "config" && setsKey && rest.length > 1) scan.configChanged = true;
  if (sub === "config" && rest.some((w) => /^alias\./i.test(w.text))) scan.aliasChanged = true;
  if (changesRemotes(sub, rest)) scan.remotesChanged = true;
}

/** The git words of a segment run in `base`: a config write, a push, or a commit with its identity.
 * An alias is read as what it expands to; an alias to a shell command as that command.
 * @param {Scan} scan @param {Vars} local @param {Word[]} words @param {Where} base */
function readGit(scan, local, words, base) {
  const r = resolveGit(scan, local, words, base);
  if (!r) return;
  const { g, sub, rest } = r;
  const texts = rest.map((w) => w.text);
  noteConfig(scan, sub, rest);
  const runs = runsCommandsWhy(sub, texts);
  const push = !runs && isPushVerb(sub, texts);
  const kind = runs ? { why: runs } : commitKind(sub, texts);
  if ((push || kind) && "dir" in g.where) scan.dirs.add(g.where.dir);
  if (push) scan.pushes.push(readPush(scan, local, g.opts, sub, rest, g.where));
  if (kind && typeof kind === "object") scan.unread.push(kind.why);
  else if (kind) scan.commits.push(commitId(scan, local, { ...g, rest }, sub === "commit" ? null : kind)); // prettier-ignore
}

/** The identity one commit-creating git command records, or why it cannot be read. `kind`: null
 * for `git commit` (read with its options), else "own" / "kept" (COMMIT_VERBS).
 * @param {Scan} scan @param {Vars} local
 * @param {{ cfg: Map<string, string>, why: string | null, where: Where, rest: Word[] }} git
 * @param {"own" | "kept" | null} kind @returns {CommitId} */
function commitId(scan, local, { cfg, why, where, rest }, kind) {
  const st = kind
    ? { author: null, amend: kind === "kept", reset: false, reuse: false, why: null }
    : readArgs(rest);
  const author = authorEmail(scan, local, cfg, st, where);
  const committer = roleEmail(scan, local, cfg, "committer", where);
  const bad = why ?? st.why ?? (author !== "kept" && "why" in author ? author.why : null);
  if (bad) return { why: bad };
  if ("why" in committer) return { why: committer.why };
  return { author: /** @type {Found | "kept"} */ (author), committer };
}

/** Leading `X=v` words and transparent prefixes (`rtk`, `env`, ...) taken off a segment's words;
 * the assignments go into `local`. @param {Word[]} words @param {Vars} local */
function stripLead(words, local) {
  let w = words;
  for (;;) {
    for (let a = assignOf(w[0]); a; a = assignOf(w[0])) {
      local.set(a.name, a.value);
      w = w.slice(1);
    }
    const t = w[0]?.text ?? "";
    if (!PREFIXES.has(t) && t !== "env") return w;
    w = w.slice(1);
  }
}

/** The folder segment `k` runs in: the shared reader's `folderAt`, taken from `base`.
 * @param {Scan} scan @param {import("./shell-read.js").Cmd[]} segs @param {number} k @param {Where} base
 * @returns {Where} */
function whereAt(scan, segs, k, base) {
  if (scan.lost) return { why: scan.lost };
  if ("why" in base) return base;
  const f = folderAt(segs, k);
  return f.dir === null ? { why: f.why } : { dir: joinDir(base.dir, f.dir) };
}

/** Every commit and push of a command, with the variables in force and the folder each runs in.
 * A shell's `-c` script and `eval` are read again. @param {Scan} scan @param {string} command @param {Where} base */
function scanCommand(scan, command, base) {
  const segs = lexCommands(command);
  segs.forEach((seg, k) => {
    // A shell's `-c` string and an `eval` are read again by `nested`, with the variables in force.
    if (seg.via === "c" || seg.via === "eval") return;
    /** @type {Vars} */
    const local = new Map();
    const words = stripLead(dropRedirections(seg.words).words, local);
    if (!words.length) persist(scan, seg.words, seg.grouped, false);
    const head = baseName(words[0]?.text ?? "");
    hidden(scan, hiddenAct(words, head));
    const where = whereAt(scan, segs, k, base);
    if (EXPORTS.has(head) || head === "unset")
      persist(scan, words.slice(1), seg.grouped, head === "unset");
    else if (head === "git") readGit(scan, local, words, where);
    else if (head === "gh")
      scan.gh.push(words.some((w) => w.expand || w.unclosed) ? { why: "a gh argument uses a shell expansion" } : words.slice(1).map((w) => w.text)); // prettier-ignore
    else if (SHELLS.has(head) || head === "eval")
      nested(scan, local, words, head === "eval", where);
  });
}

/** Record a git or gh command the scan cannot read word by word (`hiddenAct`).
 * @param {Scan} scan @param {"push" | "act" | "gh" | null} act */
function hidden(scan, act) {
  const why = `a ${act === "gh" ? "gh" : "git"} command is written in a form this check cannot read (behind a command it does not know, or inside $(…) or backticks)`; // prettier-ignore
  if (act === "push") scan.pushes.push({ why });
  else if (act === "act") scan.unread.push(why);
  else if (act === "gh") scan.gh.push({ why });
}

/** `sh -c '<script>'` or `eval <words>`: the script read as its own command, in a copy of the
 * variables, from the folder the segment runs in. An `eval` that moves the folder leaves every
 * later segment's folder unknown (`folderAt` does not look inside an eval).
 * @param {Scan} scan @param {Vars} local @param {Word[]} words @param {boolean} isEval @param {Where} where */
function nested(scan, local, words, isEval, where) {
  const c = words.findIndex((w, k) => k > 0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(w.text));
  const script = isEval
    ? words
        .slice(1)
        .map((w) => w.text)
        .join(" ")
    : c === -1
      ? null
      : words[c + 1]?.text;
  if (script == null) return;
  scanInner(scan, local, script, where);
  const moves = lexCommands(script).some((s) => MOVE_WORDS.has(baseName(s.words[0]?.text ?? "")));
  if (isEval && moves)
    scan.lost =
      "an eval changes the folder, so later commands run in a folder this check cannot follow";
}

/** A script read as its own command, in a copy of the variables with `local` on top, from `where`;
 * what it changes for the rest of the line is kept. @param {Scan} scan @param {Vars} local
 * @param {string} script @param {Where} where */
function scanInner(scan, local, script, where) {
  const inner = { ...scan, vars: new Map([...scan.vars, ...local]) };
  scanCommand(inner, script, where);
  scan.configChanged ||= inner.configChanged;
  scan.remotesChanged ||= inner.remotesChanged;
  scan.aliasChanged ||= inner.aliasChanged;
}

/** Why a found email is refused: what was found, what the project needs, and what to do.
 * @param {string} role @param {Found} f @param {string} want */
function mismatch(role, f, want) {
  const key = /^(\w+\.email) in this repo's git config$/.exec(f.source)?.[1];
  const fix = key
    ? `Set it with \`git config ${key} ${want}\` in this repo, then commit again.`
    : `Remove ${f.source} or set it to ${want}.`;
  return `This git commit would record the ${role} email ${f.email} (from ${f.source}), but this project commits as ${want}. ${fix}`;
}

/** The facts lookup of a check's input: `factsAt` for every folder, or else the start folder's
 * user.email, remotes and default remote, with no facts for any other folder.
 * @param {{ configuredEmail?: string, remotes?: Record<string, PushRemote>, defaultRemote?: string | null, factsAt?: FactsAt }} input
 * @returns {FactsAt} */
function lookupOf({ configuredEmail = "", remotes = {}, defaultRemote = null, factsAt }) {
  if (factsAt) return factsAt;
  const here = {
    email: { user: configuredEmail, author: "", committer: "" },
    remotes,
    defaultRemote,
  };
  return (dir) =>
    dir === "" ? here : { why: `this check has no git facts for the folder ${dir}` };
}

/** Why a git command that cannot be read is refused. @param {string} why */
const unreadGit = (why) =>
  `This git command cannot be checked: ${why}. In this project a commit must record its email and a push must go to an HTTPS GitHub address; run the plain git command (no alias, wrapper or unknown option).`;

/** Allow or deny a Bash command by the email its `git commit`s would record. With no GitHub
 * identity in the project settings every command is allowed. Each commit is judged with the git
 * config of the folder it runs in (`factsAt`; without it, `configuredEmail` is the start folder's).
 * @param {{ command: string, env: Record<string, string | undefined>, configuredEmail?: string, factsAt?: FactsAt, github: GithubIdentity | null }} input
 * @returns {IdentityDecision} */
export function checkCommitIdentity(input) {
  const { command, env, github } = input;
  if (!github) return { decision: "allow", reason: "no GitHub identity is set for this project" };
  const want = github.commitEmail;
  const scan = scanOf(command, env, lookupOf(input));
  const unread = (/** @type {string} */ why) => ({
    decision: /** @type {const} */ ("deny"),
    reason: `This git commit cannot be checked: ${why}. This project commits as ${want}; run a plain \`git commit\` with no identity override.`,
  });
  if (scan.unread.length) return { decision: "deny", reason: unreadGit(scan.unread[0] ?? "") };
  if (scan.commits.length < countCommits(command))
    return unread("a git commit is written in a form this check cannot read");
  for (const c of scan.commits) {
    if ("why" in c) return unread(c.why);
    if (c.author !== "kept" && norm(c.author.email) !== norm(want))
      return { decision: "deny", reason: mismatch("author", c.author, want) };
    if (norm(c.committer.email) !== norm(want))
      return { decision: "deny", reason: mismatch("committer", c.committer, want) };
  }
  return {
    decision: "allow",
    reason: scan.commits.length ? `every commit records ${want}` : "no git commit",
  };
}

/** A fresh scan of a command. @param {string} command @param {Record<string, string | undefined>} env @param {FactsAt} at */
function scanOf(command, env, at) {
  /** @type {Scan} */
  const scan = {
    env,
    at,
    vars: new Map(),
    configChanged: false,
    commits: [],
    pushes: [],
    dirs: new Set(),
    lost: null,
    remotesChanged: false,
    unread: [],
    gh: [],
    aliasChanged: false,
  };
  scanCommand(scan, command, { dir: "" });
  return scan;
}

/** The folders, relative to where the command starts ("" = there), that its commits and pushes run
 * in and that can be read: the ones whose git facts a caller reads for `factsAt`. @param {string} command */
export function gitFolders(command) {
  return [...scanOf(command, {}, () => ({ why: "" })).dirs];
}

/** Allow or deny a Bash command by its `git push`es. No GitHub block: allowed. `noAgentPush`: every
 * push is denied. Otherwise each push must go to an HTTPS GitHub address, judged with the remotes
 * of the folder it runs in (`factsAt`, or `remotes` / `defaultRemote` for the start folder); one it
 * cannot read is denied.
 * @param {{ command: string, github: { noAgentPush: boolean } | null, remotes?: Record<string, PushRemote>, defaultRemote?: string | null, factsAt?: FactsAt }} input
 * @returns {IdentityDecision} */
export function checkPushIdentity(input) {
  const { command, github } = input;
  if (!github) return { decision: "allow", reason: "no GitHub identity is set for this project" };
  const at = lookupOf(input);
  const { pushes, unread, gh } = scanOf(command, {}, at);
  if (unread.length) return { decision: "deny", reason: unreadGit(unread[0] ?? "") };
  const ownerGh = github.noAgentPush && gh.some((g) => "why" in g || isOwnerOnlyGhWrite(g));
  if (ownerGh)
    return { decision: "deny", reason: `This gh call writes a pull request or a ref, or cannot be read. ${OWNER_PUSH}` }; // prettier-ignore
  if (!pushes.length) return { decision: "allow", reason: "no git push" };
  if (github.noAgentPush) return { decision: "deny", reason: OWNER_PUSH };
  for (const p of pushes) {
    const why = pushWhy(p, at);
    if (why) return { decision: "deny", reason: why };
  }
  return { decision: "allow", reason: "every push goes to an HTTPS GitHub address" };
}

/** Why a commit or push is refused because the session's GitHub identity is stale, or null. The
 * server sets `XENOMOON_GH_IDENTITY=<user>` when it installs the project's token (gh-token.js): a
 * marker that differs from the settings' `github.user`, a marker with no block, or a block with no
 * marker (the session started before the identity existed) all mean the git credentials in force
 * are not the project's. A command with no commit, push or gh call is never refused here.
 * @param {{ command: string, github: { user: string } | null, marker: string | undefined }} input */
export function staleIdentityWhy({ command, github, marker }) {
  const installed = marker === "" ? undefined : marker;
  if (github?.user === installed) return null;
  const s = scanOf(command, {}, () => ({ why: "" }));
  if (!s.commits.length && !s.pushes.length && !s.unread.length && !s.gh.length) return null;
  return `The project's GitHub user changed (settings: ${github?.user ?? "no github block"}; this session: ${installed ?? "none installed"}); restart the project server so its git and gh credentials match, then run the command again.`; // prettier-ignore
}
