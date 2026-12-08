/** The push half of the git identity guard (#140): reads a `git push` segment's destination and
 * judges it against the remotes of the folder it runs in. Pure; git-identity.js drives it. */

import { baseName } from "./shell-read.js";
import { COMMIT_VERBS } from "./git-identity.verbs.js";

/** @typedef {import("./shell-read.js").Word} Word */
/** @typedef {import("./git-identity.js").Scan} Scan */
/** @typedef {import("./git-identity.js").Vars} Vars */
/** @typedef {import("./git-identity.js").FactsAt} FactsAt */
/** `pushUrlCount`: how many push addresses git has for the remote (all are pushed to).
 * @typedef {{ url: string, pushUrl: string | null, pushUrlCount?: number }} PushRemote */
/** A push as read: its destination word (null for a bare push) and the folder it runs in, or why
 * it cannot be read. @typedef {{ dest: Word | null, dir: string } | { why: string }} PushRead */

/** The emails the commit check reads by value (a right one is allowed), `git help git` ENVIRONMENT. */
export const READ_VARS = new Set(["GIT_AUTHOR_EMAIL", "GIT_COMMITTER_EMAIL", "EMAIL"]);
/** What a variable set in a commit or push command does, for commit and push alike (`git help git`
 * ENVIRONMENT VARIABLES, `git help config` ENVIRONMENT, `gh help environment`). `harmless`: allowed;
 * each group: refused with its reason; any other GIT_* name: refused as not known to be harmless. */
export const GIT_ENV = {
  harmless: new Set(["GIT_AUTHOR_NAME", "GIT_AUTHOR_DATE", "GIT_COMMITTER_NAME", "GIT_COMMITTER_DATE", "GIT_EDITOR", "GIT_SEQUENCE_EDITOR", "GIT_PAGER", "GIT_PROGRESS_DELAY", "GIT_MERGE_VERBOSITY", "GIT_MERGE_AUTOEDIT", "GIT_TERMINAL_PROMPT", "GIT_FLUSH", "GIT_TRACE", "GIT_TRACE_SETUP", "GIT_TRACE_PERFORMANCE", "GIT_TRACE_PACK_ACCESS", "GIT_TRACE_REFS", "GIT_TRACE_SHALLOW", "GIT_TRACE_FSMONITOR", "GIT_TRACE2", "GIT_TRACE2_EVENT", "GIT_TRACE2_PERF", "GIT_LITERAL_PATHSPECS", "GIT_GLOB_PATHSPECS", "GIT_NOGLOB_PATHSPECS", "GIT_ICASE_PATHSPECS", "GIT_OPTIONAL_LOCKS", "GIT_ADVICE", "GIT_REFLOG_ACTION"]), // prettier-ignore
  groups: [
    { why: "changes where git reads its config", names: ["HOME", "XDG_CONFIG_HOME"], prefixes: ["GIT_CONFIG"] }, // prettier-ignore
    { why: "sets a credential for this command, or where git or gh gets one", names: ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GH_CONFIG_DIR", "GIT_ASKPASS", "SSH_ASKPASS"], prefixes: [] }, // prettier-ignore
    { why: "changes how git or gh connects to the remote, or proves who it is", names: ["GH_HOST", "GIT_SSH", "GIT_SSH_COMMAND", "GIT_SSH_VARIANT", "GIT_PROXY_COMMAND", "GIT_HTTP_PROXY_AUTHMETHOD", "GIT_HTTP_USER_AGENT"], prefixes: ["GIT_SSL_"] }, // prettier-ignore
    { why: "changes which repository or objects git uses", names: ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_COMMON_DIR", "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM"], prefixes: [] }, // prettier-ignore
    { why: "makes git run other programs at commit or push", names: ["GIT_EXEC_PATH", "GIT_EXTERNAL_DIFF", "GIT_TEMPLATE_DIR"], prefixes: [] }, // prettier-ignore
  ],
};
/** Why a variable set in the command is refused, or null. @param {string} n */
export function envVarWhy(n) {
  if (READ_VARS.has(n) || GIT_ENV.harmless.has(n)) return null;
  const g = GIT_ENV.groups.find((x) => x.names.includes(n) || x.prefixes.some((p) => n.startsWith(p))); // prettier-ignore
  if (g) return `${n} ${g.why}`;
  return /^GIT_/.test(n)
    ? `${n} is not on the list of variables known to be harmless here; run the command without it`
    : null;
}
/** A variable this guard refuses when the command sets it. @param {string} n */
export const configVar = (n) => envVarWhy(n) !== null;
/** Why the first refused variable the command sets (inline in the segment `local`, or earlier in the
 * line, `scan.vars`) is refused, or null. @param {Vars} local @param {Vars} vars */
export function configVarWhy(local, vars) {
  const v = [...local.keys(), ...vars.keys()].find(configVar);
  return v ? envVarWhy(v) : null;
}
/** `-c` keys by what they do; section and variable name match case-insensitively, the subsection
 * as written (`git help config`, "Syntax"). [section, variable (null = any), why] */
/** @type {Array<[string, RegExp | null, string]>} */
const INLINE_KEYS = [
  ["credential", null, "changes the credentials git uses"],
  ["url", /^(push)?insteadof$/, "rewrites the addresses git uses"],
  ["http", /^(extraheader|proxy|cookiefile|sslcert|sslkey)$/, "changes who git authenticates as or where it connects"], // prettier-ignore
  ["core", /^(sshcommand|askpass|gitproxy)$/, "changes who git authenticates as or where it connects"], // prettier-ignore
  ["remote", /^(url|pushurl|proxy)$/, "changes where git pushes"],
  ["core", /^hookspath$/, "makes git run other programs at commit or push"],
];
/** Why a `-c key=value` (commit or push) is refused, or null. @param {string} kv */
export function credentialConfigWhy(kv) {
  const raw = kv.split("=")[0] ?? "";
  const section = raw.slice(0, raw.indexOf(".") + 1).toLowerCase();
  const variable = raw.slice(raw.lastIndexOf(".") + 1).toLowerCase();
  const hit = INLINE_KEYS.find(([s, v]) => section === `${s}.` && (!v || v.test(variable)));
  return hit ? `-c ${raw.toLowerCase()} ${hit[2]}` : null;
}
export const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh"]);
const PUSH_WORDS = new Set(["push", "send-pack"]);
/** The words after `git` that mark a command this guard must read: a push, a commit-creating
 * verb, a config write (aliases, credentials), `subtree` / `lfs` (their push). A hidden `commit`
 * is left to countCommits (shell-read.cmd.js), which counts it. */
const ACT_WORDS = new Set([...PUSH_WORDS, ...Object.keys(COMMIT_VERBS), "subtree", "lfs", "config"].filter((w) => w !== "commit")); // prettier-ignore
const PUSH_TEXT = /\bgit\b[\s\S]*?\b(push|send-pack)\b/;
const ACT_TEXT = new RegExp(String.raw`\bgit\b[\s\S]*?\b(${[...ACT_WORDS].join("|")})\b`);
/** Config keys that decide where a push goes: remotes, URL rewrites, a branch's push remote, includes. */
const PUSH_CONFIG = /^(remote|url|branch|include|includeif)\./i;
const PUSH_VALUE_LONG = new Set(["--repo", "--push-option", "--receive-pack", "--exec"]);
const REMOTE_EDITS = new Set(["add", "rename", "remove", "rm", "set-url"]);
/** https://github.com/<owner>/<repo>[.git][/], no userinfo, no port. */
const HTTPS_GITHUB =
  /^https:\/\/github\.com\/[a-z0-9]+(?:-[a-z0-9]+)*\/(?!\.{1,2}\/?$)[\w.-]+\/?$/i;
const USE_HTTPS =
  "Use the HTTPS address of the repository, https://github.com/<owner>/<repo>.git, with no user or token in it";
export const OWNER_PUSH =
  "Pushing is the owner's in this project (noAgentPush is set in its GitHub settings): do not push. Report the branch and the commits that are ready instead.";

/** A `git remote` or `git config` that edits what a later push would read: a remote, a URL
 * rewrite, a branch's push remote, an include, or any key of INLINE_KEYS (credentials, an extra
 * header, an SSH command), in any scope (`--global` too). @param {string | undefined} sub @param {Word[]} rest */
export function changesRemotes(sub, rest) {
  if (sub === "remote") return REMOTE_EDITS.has(rest[0]?.text ?? "");
  return (
    sub === "config" &&
    rest.some((w) => PUSH_CONFIG.test(w.text) || credentialConfigWhy(w.text) !== null)
  );
}

/** A git or gh command this check does not read word by word — behind a prefix it does not know
 * (`sudo`, `xargs`), or inside an expansion string — and what it may do: "push", "act" (another
 * git command the guard judges), "gh", or null. A word whose only substitutions are unquoted ones
 * is left out: the reader gave their commands as commands of their own, which are judged.
 * @param {Word[]} words @param {string} head @returns {"push" | "act" | "gh" | null} */
export function hiddenAct(words, head) {
  const inside = words.filter((w) => w.expand && (!w.subst || w.held)).map((w) => w.text);
  if (inside.some((t) => PUSH_TEXT.test(t))) return "push";
  if (inside.some((t) => ACT_TEXT.test(t))) return "act";
  if (inside.some((t) => /\bgh\b/.test(t))) return "gh";
  if (head === "git" || head === "gh" || head === "eval" || SHELLS.has(head)) return null;
  const at = (/** @type {string} */ name) =>
    words.findIndex((w) => baseName(w.text.replace(/^`+/, "")) === name);
  const after = words.slice(at("git") + 1).map((w) => w.text.replace(/`+$/, ""));
  if (at("git") !== -1 && after.some((t) => PUSH_WORDS.has(t))) return "push";
  if (at("git") !== -1 && after.some((t) => ACT_WORDS.has(t))) return "act";
  return at("gh") === -1 ? null : "gh";
}

/** Why a push's `-c key=value` is refused: it changes where git pushes, or its credentials. @param {string} kv */
const pushConfigWhy = (kv) =>
  PUSH_CONFIG.test(kv) ? `-c ${kv} changes where git pushes` : credentialConfigWhy(kv);

/** Why git's options or the command's variables make the destination unknowable, or null.
 * @param {Scan} scan @param {Vars} local @param {Word[]} opts */
function pushOptionsWhy(scan, local, opts) {
  if (scan.remotesChanged)
    return "the command changes the remotes, an address rewrite or git's credentials before it pushes";
  const vars = configVarWhy(local, scan.vars);
  if (vars) return vars;
  for (let i = 0; i < opts.length; i++) {
    const w = opts[i];
    const next = opts[i + 1]?.text ?? "";
    if (w?.expand || w?.unclosed) return "a git option uses a shell expansion";
    if (w?.text.startsWith("--config-env")) return "--config-env sets git config from a variable";
    const c = w?.text === "-c" ? pushConfigWhy(next) : null;
    if (c) return c;
  }
  return null;
}

/** @typedef {{ repo: Word | null, pos: Word[], why: string | null }} PushArgs */
/** One push argument at `i`; returns the index of the last word it used.
 * @param {Word[]} rest @param {number} i @param {PushArgs} st */
function pushArg(rest, i, st) {
  const w = /** @type {Word} */ (rest[i]);
  const t = w.text;
  const eq = t.indexOf("=");
  const name = eq === -1 ? t : t.slice(0, eq);
  if (!t.startsWith("-") || t === "-") st.pos.push(w);
  else if (!t.startsWith("--")) return i + (t.indexOf("o") === t.length - 1 ? 1 : 0);
  const at = eq === -1 && PUSH_VALUE_LONG.has(name) ? i + 1 : i;
  if (name === "--repo") st.repo = eq === -1 ? (rest[at] ?? null) : { ...w, text: t.slice(eq + 1) };
  else if (name === "--no-repo") st.repo = null;
  else if (name.length > 4 && "--repo".startsWith(name))
    st.why = `${name} is an abbreviated option; write --repo in full`;
  return at;
}

/** The destination word of `git push` arguments: the first positional, else `--repo`
 * (`git help push`: the argument wins over --repo). @param {Word[]} rest
 * @returns {{ dest: Word | null } | { why: string }} */
function readPushArgs(rest) {
  /** @type {PushArgs} */
  const st = { repo: null, pos: [], why: null };
  for (let i = 0; i < rest.length && !st.why; i++) {
    if (rest[i]?.text === "--") {
      st.pos.push(...rest.slice(i + 1));
      break;
    }
    i = pushArg(rest, i, st);
  }
  if (st.why) return { why: st.why };
  const dest = st.pos[0] ?? st.repo;
  if (dest?.expand || dest?.unclosed) return { why: "the push destination uses a shell expansion" };
  return { dest };
}

/** Value options of `git subtree` (`git help subtree`: -P/--prefix, -m/--message). */
const SUBTREE_VALUE = new Set(["-P", "--prefix", "-m", "--message"]);
/** The words of a push verb that name its destination as `git push` does: `push` and `send-pack`
 * take them as they are (send-pack: `[<host>:]<directory>` first, `git help send-pack`); `subtree`
 * and `lfs` take the words after their `push`, without subtree's value options.
 * @param {string} verb @param {Word[]} rest */
function pushWords(verb, rest) {
  if (verb === "push" || verb === "send-pack") return rest;
  const after = rest.slice(rest.findIndex((w) => w.text === "push") + 1);
  return after.filter((w, k) => !SUBTREE_VALUE.has(w.text) && !SUBTREE_VALUE.has(after[k - 1]?.text ?? "")); // prettier-ignore
}

/** One push segment (`verb`: push, send-pack, subtree, lfs) run in `where` (the folder, or why it
 * is unknown). `opts`: git's global option words before the verb.
 * @param {Scan} scan @param {Vars} local @param {Word[]} opts @param {string} verb @param {Word[]} rest
 * @param {{ dir: string } | { why: string }} where @returns {PushRead} */
export function readPush(scan, local, opts, verb, rest, where) {
  const why = pushOptionsWhy(scan, local, opts);
  if (why) return { why };
  const args = readPushArgs(pushWords(verb, rest));
  if ("why" in args) return args;
  if ("why" in where) return { why: where.why };
  return { dest: args.dest, dir: where.dir };
}

/** A URL with any user or token in it masked, so a reason never prints a credential. @param {string} url */
const masked = (url) => url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, "$1***@");
/** @param {string} why */
const unreadPush = (why) =>
  `This git push cannot be checked: ${why}. Push with \`git push <remote>\` to a remote whose address is the HTTPS address of the repository. ${USE_HTTPS}.`;

/** Why a push to the remote `name` is refused, or null. @param {string} name @param {PushRemote} remote */
function remoteWhy(name, remote) {
  if ((remote.pushUrlCount ?? 1) > 1)
    return `This git push goes to the remote ${name}, which has ${remote.pushUrlCount} push addresses, and git pushes to every one of them. Keep one: \`git remote set-url --push ${name} https://github.com/<owner>/<repo>.git\` replaces them.`;
  const url = remote.pushUrl ?? remote.url;
  if (HTTPS_GITHUB.test(url)) return null;
  return `This git push goes to the remote ${name} at ${masked(url)}, which is not an HTTPS GitHub address. ${USE_HTTPS}: \`git remote set-url --push ${name} https://github.com/<owner>/<repo>.git\`.`;
}

/** Why one push is refused, or null: judged against the remotes of the folder it runs in.
 * @param {PushRead} p @param {FactsAt} factsAt */
export function pushWhy(p, factsAt) {
  if ("why" in p) return unreadPush(p.why);
  const facts = factsAt(p.dir);
  if ("why" in facts) return unreadPush(facts.why);
  if (facts.extraHeader)
    return `This git push would send the header set by ${facts.extraHeader} in git's config, which can carry another account's credential. See where it comes from with \`git config --show-origin --get-regexp 'http\\..*extraheader'\`, remove it (\`git config --unset-all <key>\` in the file shown), then push again.`; // prettier-ignore
  const { remotes, defaultRemote } = facts;
  const name = p.dest?.text ?? defaultRemote;
  if (name == null) return unreadPush("it names no remote and the default remote is not known");
  const remote = Object.hasOwn(remotes, name) ? remotes[name] : undefined;
  if (remote) return remoteWhy(name, remote);
  if (!/[:/]/.test(name))
    return `This git push names ${name}, which is not a remote of this repository. ${USE_HTTPS}.`;
  if (HTTPS_GITHUB.test(name)) return null;
  return `This git push goes to ${masked(name)}, which is not an HTTPS GitHub address. ${USE_HTTPS}.`;
}
