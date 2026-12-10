// The project's own GitHub identity (#140): a project that names a github user gets that account's
// token as GH_TOKEN, plus GIT_CONFIG_* entries routing git's github.com credentials through
// `gh auth git-credential` (so through that token). The machine's active gh account is never
// switched. XENOMOON_GH_IDENTITY marks the token and entries as ours, so a later call (also in a
// self-restarted heir, which inherits the env) removes them when the block is gone or fails.
import { spawnSync } from "node:child_process";
import { readGithubSettings } from "../../lib/project-settings.js";

const GH_TIMEOUT_MS = 10_000;
const MARK = "XENOMOON_GH_IDENTITY";
const HELPER_KEY = "credential.helper";
// "" resets the helper list (gitcredentials(7)), then gh answers with the process's GH_TOKEN.
const OUR_PAIRS = [
  [HELPER_KEY, ""],
  [HELPER_KEY, "!gh auth git-credential"],
];
// Inherited overrides that would hand a publish to another identity or prompt for one (git(1)).
const OWNER_ENV_DROP = ["GIT_SSH_COMMAND", "GIT_SSH", "GIT_ASKPASS", "SSH_ASKPASS"];

/** @typedef {{ status: number | null, stdout: string, error?: Error }} GhResult */
/** @typedef {(args: string[]) => GhResult} GhRun */
/** @typedef {(projectDir: string) => { user: string } | null} ReadGithub */
/** @typedef {Record<string, string | undefined>} Env */

/** Run `gh` without a shell and with a time limit. stderr is dropped (never read), and the
 * child gets no GH_TOKEN/GITHUB_TOKEN, so `gh auth token --user` answers from its own store.
 * @type {GhRun} */
export function runGh(args) {
  const env = { ...process.env };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  const r = spawnSync("gh", args, {
    encoding: "utf8",
    timeout: GH_TIMEOUT_MS,
    shell: false,
    env,
    stdio: ["ignore", "pipe", "ignore"],
  });
  return { status: r.status, stdout: r.stdout ?? "", error: r.error };
}

/** @param {unknown} e @returns {string} */
const messageOf = (e) => (e instanceof Error ? e.message : String(e));

/** @typedef {{ span: number, pairs: string[][] }} PairList span: indices the list occupies */

/** @param {Env} env @param {number} i @returns {string[] | null} */
function pairAt(env, i) {
  const k = env[`GIT_CONFIG_KEY_${i}`];
  const v = env[`GIT_CONFIG_VALUE_${i}`];
  return k === undefined || v === undefined ? null : [k, v];
}

/** The GIT_CONFIG_KEY/VALUE pairs. Unset or empty count = 0 (git-config(1) ENVIRONMENT); a
 * count git refuses ("bogus count") keeps the complete pairs contiguous from index 0.
 * @param {Env} env @returns {PairList} */
function readPairs(env) {
  const raw = env.GIT_CONFIG_COUNT ?? "";
  if (raw === "") return { span: 0, pairs: [] };
  /** @type {string[][]} */
  const pairs = [];
  if (!/^\d+$/.test(raw)) {
    for (let p = pairAt(env, 0); p; p = pairAt(env, pairs.length)) pairs.push(p);
    return { span: pairs.length, pairs };
  }
  const span = Number(raw);
  for (let i = 0; i < span; i++) {
    const p = pairAt(env, i);
    if (p) pairs.push(p); // a pair with a missing key or value (git stops on it) is dropped
  }
  return { span, pairs };
}

/** Rewrite the GIT_CONFIG_* list as `pairs`, contiguous from 0 (no count when it is empty).
 * @param {Env} env @param {number} span @param {string[][]} pairs */
function writePairs(env, span, pairs) {
  for (let i = 0; i < span; i++) {
    delete env[`GIT_CONFIG_KEY_${i}`];
    delete env[`GIT_CONFIG_VALUE_${i}`];
  }
  pairs.forEach(([k, v], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = k;
    env[`GIT_CONFIG_VALUE_${i}`] = v;
  });
  if (pairs.length) env.GIT_CONFIG_COUNT = String(pairs.length);
  else delete env.GIT_CONFIG_COUNT;
}

/** @param {string[][]} pairs @param {number} i */
const ourPairAt = (pairs, i) =>
  OUR_PAIRS.every(([k, v], j) => pairs[i + j]?.[0] === k && pairs[i + j]?.[1] === v);

/** Remove what an earlier call of this module put in env (only when its marker is there).
 * Ours is the LAST matching sequence (always appended), so an equal foreign one stays.
 * @param {Env} env */
function clearOurIdentity(env) {
  if (env[MARK] === undefined) return;
  const { span, pairs } = readPairs(env);
  for (let i = pairs.length - OUR_PAIRS.length; i >= 0; i--)
    if (ourPairAt(pairs, i)) {
      pairs.splice(i, OUR_PAIRS.length);
      break;
    }
  writePairs(env, span, pairs);
  delete env.GH_TOKEN;
  delete env[MARK];
}

/** `gh auth token --user` for the user, or a throw naming the user (never the token or output).
 * `who` names the user in the messages; `fix` is the alternative offered after `gh auth login`.
 * @param {GhRun} run @param {string} user @param {{ who?: string, fix?: string }} [words]
 * @returns {string} */
function lookupToken(run, user, words = {}) {
  const {
    who = `the project's github user "${user}"`,
    fix = ", or fix github.user in the project's settings file",
  } = words;
  const result = run(["auth", "token", "--user", user]);
  const code = /** @type {NodeJS.ErrnoException | undefined} */ (result.error)?.code;
  if (code === "ENOENT")
    throw new Error(
      `GitHub identity: the GitHub CLI "gh" was not found on PATH; install it, then run \`gh auth login\` and sign in as ${user}.`,
    );
  if (code === "ETIMEDOUT")
    throw new Error(
      `GitHub identity: looking up the token of ${who} timed out after ${GH_TIMEOUT_MS / 1000} s (gh auth token --user ${user}). Check that \`gh auth status\` answers, then start again.`,
    );
  const token = result.stdout.trim();
  if (result.error || result.status !== 0 || !token)
    throw new Error(
      `GitHub identity: ${who} is not logged in on this machine (gh auth token --user ${user} failed${code ? `: ${code}` : ""}). Run \`gh auth login\` and sign in as ${user}${fix}.`,
    );
  return token;
}

/**
 * With a github block: set `env.GH_TOKEN` to that user's token and append the git credential
 * entries after any existing GIT_CONFIG_* pairs (once, however often it is called). Without one:
 * no gh call; only what an earlier call put there is removed. GITHUB_TOKEN is left alone:
 * `gh help environment` ranks GH_TOKEN first. Throws (never with the token or gh's output) when
 * it cannot apply, after removing what an earlier call put there.
 * @param {{ projectDir: string, env: Env, run?: GhRun, readSettings?: ReadGithub }} opts
 * @returns {{ user: string } | null}
 */
export function applyProjectGithubIdentity({
  projectDir,
  env,
  run = runGh,
  readSettings = readGithubSettings,
}) {
  let settings;
  try {
    settings = readSettings(projectDir);
  } catch (e) {
    clearOurIdentity(env);
    throw new Error(
      `GitHub identity: the project's github block cannot be used (${messageOf(e)}). Fix the settings file, then start again.`,
      { cause: e },
    );
  }
  clearOurIdentity(env);
  if (!settings) return null;
  const { user } = settings;
  const token = lookupToken(run, user);
  const { span, pairs } = readPairs(env);
  writePairs(env, span, [...pairs, ...OUR_PAIRS]);
  env.GH_TOKEN = token;
  env[MARK] = user;
  return { user };
}

/**
 * The env a child that publishes to the framework repo `owner/name` runs with (#147): a copy of
 * `base` without the project's identity (GH_TOKEN, GITHUB_TOKEN, our GIT_CONFIG_* pairs, the
 * marker) and with the repo owner's token as GH_TOKEN plus the entries routing github.com HTTPS
 * through `gh auth git-credential`. `{ refusal }` names `gh auth login` and the owner, never the
 * token. `base` is never changed.
 * @param {string} repo @param {{ run?: GhRun, base?: Env }} [deps]
 * @returns {{ env: Env } | { refusal: string }}
 */
export function frameworkOwnerEnv(repo, { run = runGh, base = process.env } = {}) {
  const [owner = "", name, extra] = repo.split("/");
  if (!owner || !name || extra !== undefined)
    return { refusal: `GitHub identity: "${repo}" is not an owner/name repo` };
  const env = { ...base };
  clearOurIdentity(env);
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  let token;
  try {
    token = lookupToken(run, owner, {
      who: `the framework repo's owner "${owner}"`,
      fix: `, the GitHub user that owns ${repo}`,
    });
  } catch (e) {
    return { refusal: messageOf(e) };
  }
  const { span, pairs } = readPairs(env);
  writePairs(env, span, [...pairs, ...OUR_PAIRS]);
  for (const key of OWNER_ENV_DROP) delete env[key];
  env.GIT_TERMINAL_PROMPT = "0";
  env.GH_TOKEN = token;
  return { env };
}

/** @typedef {(cmd: string, args: string[], opts?: { cwd?: string, allowFail?: boolean, env?: Env }) => { status: number, out: string, err: string }} GitExec */

/** `url` after the longest matching rewrite in `rules`, git-config(1) "url.<base>.insteadOf": "Any
 * URL that starts with this value will be rewritten to start, instead, with <base> [...] the longest
 * match is used"; the rule used, or undefined when none matches.
 * @param {string} url @param {Rewrite[]} rules @returns {{ to: string, rule?: Rewrite }} */
function rewriteOf(url, rules) {
  let rule;
  for (const r of rules)
    if (url.startsWith(r.from) && (!rule || r.from.length > rule.from.length)) rule = r;
  return { to: rule ? rule.base + url.slice(rule.from.length) : url, rule };
}

/** @typedef {{ origin: string, key: string, base: string, from: string, push: boolean }} Rewrite */

/**
 * The refusal when git, run in `dir` with `env`, would fetch from or push to another address than
 * `url`: the effective fetch address is `url` after the longest matching `url.<base>.insteadOf`;
 * the effective push address is `url` after the longest matching `url.<base>.pushInsteadOf`, else
 * the fetch address (git-config(1), "Variables": url.<base>.insteadOf and url.<base>.pushInsteadOf).
 * Keys come from every config file git reads in `dir`, conditional includes and GIT_CONFIG_* pairs
 * included. A rewrite that leaves the address unchanged passes. Else null.
 * @param {{ url: string, dir: string, env: Env, exec: GitExec }} at @returns {string | null}
 */
export function urlRewriteRefusal({ url, dir, env, exec }) {
  const args = [
    "config",
    "--show-origin",
    "--get-regexp",
    "^url\\..*\\.(insteadof|pushinsteadof)$",
  ];
  const r = exec("git", args, { cwd: dir, env, allowFail: true });
  if (r.status === 1 && !r.out.trim()) return null; // no such key anywhere
  if (r.status !== 0)
    return `the git url rewrites could not be read (git config failed); nothing was published:\n${(r.err || r.out).trim()}`;
  /** @type {Rewrite[]} */
  const rules = [];
  for (const line of r.out.split("\n")) {
    const m = /^([^\t]*)\t(url\.(.*)\.(insteadof|pushinsteadof))(?: (.*))?$/.exec(line);
    if (!m) continue;
    const [, origin = "", key = "", base = "", kind, from = ""] = m;
    rules.push({ origin, key, base, from, push: kind === "pushinsteadof" });
  }
  const fetch = rewriteOf(
    url,
    rules.filter((x) => !x.push),
  );
  const pushed = rewriteOf(
    url,
    rules.filter((x) => x.push),
  );
  const push = pushed.rule ? pushed : fetch;
  const bad = [fetch, push].find((x) => x.to !== url)?.rule;
  return bad
    ? `git would not publish to ${url} over HTTPS: the git setting ${bad.key} (${bad.origin}) rewrites that address. Remove that key from that config (git config unset), then try again; nothing was published.`
    : null;
}

/** The user whose token this module installed in `env`, or undefined. @param {Env} env */
export const installedUser = (env) => env[MARK];

/** THE staleness rule (#140), `github` being the block read now and the marker the user installed
 * at start: block + marker naming the same user → ok; no block + no marker → ok; every other
 * combination throws: marker of another user (changed), marker but no block (removed), block but
 * no marker (added after the server started without it; the CLI installs it first, see
 * `enterProjectIdentity`). @param {{ user: string } | null | undefined} github @param {Env} [env] */
export function assertIdentityCurrent(github, env = process.env) {
  const had = env[MARK];
  if (had === github?.user) return; // both absent, or the same user
  if (had === undefined)
    throw new Error(
      `this project now names the GitHub user ${github?.user}, and the project server was started without it; restart the project server`,
    );
  const restart = "restart the project server so every tool runs as the user the settings name";
  if (!github)
    throw new Error(`the project's GitHub user ${had} was removed from its settings; ${restart}`);
  throw new Error(`the project's GitHub user changed from ${had} to ${github.user}; ${restart}`);
}
