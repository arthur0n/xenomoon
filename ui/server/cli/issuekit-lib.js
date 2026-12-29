// issuekit — shared plumbing: shell helpers, argv parsing, project config, `gh --json` shapes.
//
// Split out of issuekit.js so the CLI's two halves (the attempt LOG and the branch/PR PLUMBING)
// stay under the repo's file-size limit and can be read independently.
//
// IMPORTANT: always shells to RAW `gh` (never `rtk gh`, which truncates labels).

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, realpathSync } from "node:fs";
import { join, dirname, sep } from "node:path";
import { tmpdir } from "node:os";
import { findWorkspace, repoFor, onlyChild, childFolderProblem, workspaceChild, repoInOrder, gitRemoteSlug } from "../../lib/workspace.js"; // prettier-ignore
import { worktreeChild } from "../../lib/linked-worktrees.js";
import { resolveGithubContext, issueRefForm, issuesRepoDiffers } from "../../lib/github-context.js"; // prettier-ignore
import { applyProjectGithubIdentity, assertIdentityCurrent, installedUser } from "../core/gh-token.js"; // prettier-ignore
import { assertNoRealGhWriteInTest } from "./gh-test-guard.js";

/**
 * Flags parsed off argv. A flag is a string when it took a value and `true` when it is one of
 * the known booleans, so every read that needs a string coerces — see `str()`.
 * @typedef {Record<string, string | boolean | undefined>} Flags
 */

/**
 * The slice of `gh --json` output this tool reads. Everything is optional: `gh` omits fields
 * that were not requested, and a partial object must never crash the CLI mid-write.
 * @typedef {{ number?: number, title?: string, state?: string, url?: string, body?: string,
 *   labels?: ({ name?: string } | string)[],
 *   comments?: { body?: string, author?: { login?: string }, createdAt?: string }[],
 *   baseRefName?: string, headRefName?: string, headRefOid?: string,
 *   mergeStateStatus?: string, mergeable?: string,
 *   statusCheckRollup?: { conclusion?: string, state?: string, status?: string, name?: string, context?: string }[],
 *   conclusion?: string, headSha?: string, displayTitle?: string, updatedAt?: string }} GhNode
 */

/**
 * `.issuekit.json` — written by `init`, read by everything. Every key is optional: a config
 * written by an older version must still load rather than crash the CLI. `deployJobs`: the exact
 * names of the deploy workflow's deploy jobs (`deploy-check <issue#>`; unset: names starting "deploy"). `deployInputs`: the
 * inputs the Publish deploy part passes when it starts the deploy workflow (#201). It must be an
 * object of strings, `{}` for a workflow with no inputs; unset or any other value blocks that start
 * (`deploy-no-inputs`), because a run with the workflow's default inputs may deploy nothing.
 * @typedef {{ repo?: string, ghUser?: string, base?: string, branchPrefix?: string,
 *   mergeMethod?: string, deployWorkflow?: string, prodBranch?: string,
 *   deployJobs?: string[], deployInputs?: Record<string, string> }} IssuekitConfig
 */

/** Read a flag as a string, or undefined. @param {string | boolean | undefined} v */
export const str = (v) => (v === undefined || v === true || v === false ? undefined : String(v));

/** A flag read where BLANK counts as unset (`--label ""` means "no label", not an empty label).
 * @param {string | boolean | undefined} v @param {string} fallback @returns {string} */
export const strOr = (v, fallback) => {
  const s = str(v);
  return s?.trim() ? s : fallback;
};

/** Parse JSON that may be anything at all; a non-object (or invalid) payload reads as null.
 * @param {string} raw @returns {Record<string, unknown> | null} */
export const parseObject = (raw) => {
  try {
    const parsed = /** @type {unknown} */ (JSON.parse(raw));
    return parsed && typeof parsed === "object"
      ? /** @type {Record<string, unknown>} */ (parsed)
      : null;
  } catch {
    return null;
  }
};

// ── tiny shell helpers ───────────────────────────────────────────────────────
/** `timeout` (ms): the process is stopped after it, and the call fails saying it timed out.
 * No timeout unless a caller asks for one. `env`: the child's whole env (default: inherited).
 * @typedef {{ input?: string, allowFail?: boolean, cwd?: string, timeout?: number,
 *   env?: Record<string, string | undefined> }} RunOpts */
/** @typedef {{ status: number, out: string, err: string }} RunResult */

/** A process that cannot start reports its spawn error in `err`; one stopped by `timeout`
 * reports "<cmd> timed out after <n> ms and was stopped".
 * @param {string} cmd @param {string[]} args @param {RunOpts} [opts] @returns {RunResult} */
export function run(cmd, args, { input, allowFail, cwd, timeout, env } = {}) {
  assertNoRealGhWriteInTest(cmd, args, env); // a test never writes to the real GitHub
  const r = spawnSync(cmd, args, {
    encoding: "utf8",
    input,
    cwd,
    maxBuffer: 64 * 1024 * 1024,
    ...(timeout ? { timeout } : {}),
    ...(env ? { env } : {}),
  });
  // spawnSync on a timeout: status null, signal SIGTERM, error.code "ETIMEDOUT".
  const timedOut = /** @type {NodeJS.ErrnoException | undefined} */ (r.error)?.code === "ETIMEDOUT";
  const stopped = `${cmd} timed out after ${timeout} ms and was stopped`;
  if (r.status !== 0 && !allowFail) {
    const msg = timedOut ? stopped : (r.stderr || r.stdout || `${cmd} failed`).trim();
    throw new Error(msg);
  }
  const err = timedOut ? stopped : (r.error ? r.error.message : (r.stderr ?? "")).trim();
  return { status: r.status ?? 1, out: (r.stdout || "").trim(), err };
}

/** @param {string[]} args @param {RunOpts} [opts] */
export const gh = (args, opts) => run("gh", args, opts);

/** Raw `gh --json` output. Callers pick the shape via `ghNode` / `ghNodes` — nothing reads it
 * untyped, so a field this tool never requested can never be dereferenced by accident.
 * @param {string[]} args @returns {unknown} */
export const ghJson = (args) => JSON.parse(gh(args).out || "null");

/** One issue/PR node. @param {string[]} args @returns {GhNode} */
export const ghNode = (args) => /** @type {GhNode} */ (ghJson(args) ?? {});

/** A list of issue/PR nodes. @param {string[]} args @returns {GhNode[]} */
export const ghNodes = (args) => /** @type {GhNode[]} */ (ghJson(args) ?? []);

/** `cwd`: the folder git runs in (default the process's). @param {string[]} args @param {string} [cwd] */
export function git(args, cwd) {
  const r = run("git", args, { allowFail: true, cwd });
  return r.status === 0 ? r.out : "";
}

// ── arg parsing ──────────────────────────────────────────────────────────────
export const BOOL = new Set([
  "close",
  "force",
  "full",
  "template",
  "help",
  "apply",
  "when-green",
  "resolve",
  "set-upstream",
  "upstream",
  "digest",
]);

/** @param {string[]} argv @returns {{ pos: string[], flags: Flags }} */
export function parseArgs(argv) {
  /** @type {string[]} */
  const pos = [];
  /** @type {Flags} */
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i] ?? "";
    // Short flags too (`-m "msg"`), not just `--long`. A bare "-" is a VALUE — it means stdin for
    // the `*-file` flags — so it is never read as a flag name.
    if (t.startsWith("-") && t !== "-") {
      const name = t.replace(/^--?/, "");
      if (BOOL.has(name)) flags[name] = true;
      else if (i + 1 < argv.length && !(argv[i + 1] ?? "").startsWith("--"))
        flags[name] = argv[++i];
      else flags[name] = true;
    } else pos.push(t);
  }
  return { pos, flags };
}

/** A `.issuekit.json` that EXISTS but cannot be read is fatal, never "absent": treating it as
 * absent would let `resolveRepo` fall back to whatever repo the cwd happens to point at, so a
 * corrupt project binding would silently write issues to the wrong repository.
 * @param {string} raw @param {string} where @returns {IssuekitConfig} */
function parseConfig(raw, where) {
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`${where} is not valid JSON — fix it or delete it`, { cause: e });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error(`${where} must contain a JSON object`);
  return /** @type {IssuekitConfig} */ (parsed);
}

/** @param {string} [start] @returns {{ path: string, dir: string, cfg: IssuekitConfig } | null} */
export function findConfig(start = process.cwd()) {
  let dir = start;
  for (;;) {
    const p = join(dir, ".issuekit.json");
    if (existsSync(p)) return { path: p, dir, cfg: parseConfig(readFileSync(p, "utf8"), p) };
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Inside a multi-repo workspace (ui/lib/workspace.js), a `.issuekit.json` at or above the
 * workspace PARENT must not pin every child to one repo (probe #35 item 7).
 *   - cwd in a child → the child's repo in the one order (`repoInOrder`, #279): the manifest
 *     `remote` (GitHub), else the child's OWN config's `repo` (`c` found in the child; a parent's
 *     config is never taken), else the child's git origin; none → null, with `ignoreConfig` so gh
 *     resolves from the child's own origin;
 *   - cwd at the parent with a config there → THROW: nothing names a child, and guessing is the bug.
 * "In a child" (cwd or the config's folder) includes a linked worktree of it (`workspaceChild`).
 * @param {string} cwd @param {{ dir: string, cfg?: IssuekitConfig } | null} c
 * @returns {{ repo: string | null, ignoreConfig: boolean }} */
export function workspaceRepo(cwd, c) {
  const none = { repo: null, ignoreConfig: false };
  const ws = findWorkspace(cwd);
  if (!ws) return none;
  const child = workspaceChild(ws, cwd); // a child folder or its linked worktree beside it (#198)
  if (!child) {
    if (!c) return none; // no pin to misapply — gh in cwd answers, or fails loudly
    throw new Error(
      `cwd ${cwd} is the workspace parent (${ws.file}), not a child repo — ` +
        `cd into one of [${ws.repos.map((r) => r.name).join(", ")}] or pass --repo owner/name.`,
    );
  }
  const own = () => (c && workspaceChild(ws, c.dir) === child ? c.cfg?.repo : null);
  return { repo: repoInOrder(child.remote, own, () => gitRemoteSlug(child.dir)), ignoreConfig: true }; // prettier-ignore
}

/** A path with symlinks resolved where it exists (macOS /var → /private/var). @param {string} p */
export const realOr = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/**
 * The `.issuekit.json` that belongs to the project at `start` itself: the one `findConfig`
 * finds from the REAL path of `start` (symlinks resolved), only when it sits at or below the
 * git toplevel (or at the folder itself when git says it is not in a git repository). A config
 * in a parent folder outside that boundary is not the project's: null. Any other git failure
 * (a timeout, git missing) throws: the boundary is unknown, so nothing may be guessed.
 * `run`: the process runner (the caller adds its timeout).
 * @param {string} start @param {{ run?: typeof run }} [opts]
 * @returns {{ path: string, dir: string, cfg: IssuekitConfig } | null} */
export function projectConfig(start, { run: exec = run } = {}) {
  const cwd = realOr(start);
  const c = findConfig(cwd);
  if (!c) return null;
  const top = exec("git", ["rev-parse", "--show-toplevel"], { cwd, allowFail: true });
  let bound = cwd;
  if (top.status === 0 && top.out) bound = realOr(top.out);
  else if (!/not a git repository/.test(top.err))
    throw new Error(
      `the git repo of ${start} could not be read (${top.err || `git exited ${top.status}`})`,
    );
  return c.dir === bound || c.dir.startsWith(bound + sep) ? c : null;
}

/** The repo the workspace manifest or config `c` names for `cwd`, else null.
 * @param {string} cwd @param {{ dir: string, cfg?: IssuekitConfig } | null} c
 * @returns {string | null} */
export function configuredRepo(cwd, c) {
  const w = workspaceRepo(cwd, c);
  if (w.repo) return w.repo;
  return c?.cfg?.repo && !w.ignoreConfig ? c.cfg.repo : null;
}

/**
 * The GitHub repo of a folder as gh sees it (`gh repo view` run there): the repo the commit gate
 * reads issues from. `repo` is owner/name, or empty with `err` saying why gh could not tell.
 * @param {string} [cwd] @returns {{ repo: string, err: string }}
 */
export function folderRepo(cwd) {
  const r = gh(["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], {
    allowFail: true,
    cwd,
  });
  if (r.status === 0 && r.out) return { repo: r.out, err: "" };
  return { repo: "", err: r.err || `gh repo view exited ${r.status} with no repo` };
}

/** @typedef {{ path?: string, dir: string, cfg?: IssuekitConfig } | null} FoundConfig */

/** The `github` block of the project's settings at `cwd` (#140), null when none. THROWS naming
 * the file when the settings or the block are broken. `config`: the `.issuekit.json` already
 * found from `cwd`, passed through so it is read once.
 * @param {string} cwd @param {FoundConfig} config */
export function projectGithub(cwd, config) {
  const real = realOr(cwd);
  const lookup = (/** @type {string} */ d) => (d === cwd || d === real ? config : findConfig(d));
  const github = resolveGithubContext(cwd, { config: lookup }).github;
  assertIdentityCurrent(github); // a token installed for another user is stale (#140 G5)
  return github;
}

/** The home of the issue this CLI run acts on (#265): the repo whose issue list holds a repo key's
 * issue (`x#12`), set once by `enterVerbIssue` (issuekit-issue-ref.js) beside the flags, never as
 * `--repo`; null (a bare number, or no issue) = the issues repo as before.
 * @type {string | null} */
let issueHome = null;
/** The repo key (`x#12`) `enterVerbIssue` resolved for this run, beside its home; null otherwise.
 * @type {string | null} */
let issueKey = null;

/** @param {string | null} home @param {string | null} [key] the repo key the home belongs to */
export function setIssueHome(home, key = null) {
  issueHome = home;
  issueKey = home ? key : null;
}

/** How this run names issue `num` in a branch, a worktree or a commit (#265): the repo key
 * `enterVerbIssue` resolved (`x#12`) when `num` is its number, else `num` as given.
 * @param {string | number} num @returns {string} */
export function issueKeyOf(num) {
  const n = /#(\d+)$/.exec(issueKey ?? "")?.[1];
  return issueKey && n === String(num).replace(/^0+(?=\d)/, "") ? issueKey : String(num);
}

/** The ISSUES repo: the issue's home (`setIssueHome`) > --repo > the settings' `github.issuesRepo`
 * > `resolveCodeRepo`'s order. `config`: the `.issuekit.json` the caller already found from `cwd`
 * (omitted: found here).
 * @param {Flags} flags @param {string} [cwd] @param {FoundConfig} [config] @returns {string} */
export function resolveRepo(flags, cwd = process.cwd(), config) {
  return issueHome ?? issuesRepoAsBefore(flags, cwd, config);
}

/** `resolveRepo` without the issue's home. @param {Flags} flags @param {string} cwd
 * @param {FoundConfig | undefined} config @returns {string} */
function issuesRepoAsBefore(flags, cwd, config) {
  const flagRepo = str(flags.repo);
  if (flagRepo) return flagRepo;
  const c = config === undefined ? findConfig(cwd) : config;
  findWorkspace(cwd); // a broken manifest fails here with the message it always had
  return projectGithub(cwd, c)?.issuesRepo ?? resolveCodeRepo(flags, cwd, c);
}

/** THE folder a code action at `cwd` works in (every verb's code folder comes from here, and
 * `enterCodeFolder` moves into it): the only child (`onlyChild`) when `cwd` is in a workspace with
 * exactly one child repo and in no child (the parent or a notes folder of it) nor in a registered
 * linked worktree of one (`worktreeChild`: `issuekit worktree` makes it beside the child), else
 * `cwd` itself.
 * THROWS on a broken manifest, and when the only child fails `childFolderProblem`: no fallback to
 * the parent or to git's climb. The path returned is the manifest's, never the link's target.
 * @param {string} cwd @returns {string} */
export function codeFolder(cwd) {
  const ws = findWorkspace(cwd);
  if (!ws || repoFor(ws, cwd)) return cwd;
  const child = onlyChild(ws);
  if (!child) return cwd;
  const problem = childFolderProblem(ws, child);
  if (problem)
    throw new Error(
      `workspace manifest ${ws.file} lists one child, "${child.path}" (${child.dir}), and ${problem}. ` +
        `The verb stops: fix that entry's "path" or clone the repo there, or run the verb inside the repo.`,
    );
  return worktreeChild(ws, cwd) ? cwd : child.dir; // a sibling worktree is its own code folder
}

// code repo: --repo (as `flagRepos` allows) > workspace child (manifest) > .issuekit.json > current
// repo (gh in cwd); never `github.issuesRepo` — pull requests, branches and CI live in the code
// repo. At the parent of a one-child workspace: the answer inside that child (`codeFolder`).
/** @param {Flags} flags @param {string} [cwd] @param {FoundConfig} [config] @returns {string} */
export function resolveCodeRepo(flags, cwd = process.cwd(), config) {
  const flagRepo = str(flags.repo);
  if (flagRepo) return flagRepos(flagRepo, cwd, config, cliVerb()).code;
  const dir = codeFolder(cwd);
  const found = dir !== cwd || config === undefined ? findConfig(dir) : config;
  const repo = configuredRepo(dir, found);
  if (repo) return repo;
  const here = folderRepo(dir); // #283: gh asks in the folder given, never in the process cwd
  if (here.repo) return here.repo;
  throw new Error(
    "No repo. Pass --repo owner/name, run `issuekit init`, or run inside a GitHub repo.",
  );
}

/** The repos one verb talks to, resolved once (#140): `issues` for every issue read, `code` for
 * refs, pull requests, checks and merges, `form` how this project's text cites an issue. With no
 * `github.issuesRepo` both are `resolveRepo`'s answer, as before; `--repo` is `flagRepos`'s.
 * @typedef {{ code: string, issues: string, form: import("../../lib/github-context.js").IssueRefForm }} VerbRepos */
/** `verb`: the verb as typed (`cliVerb`), which `flagRepos` judges `--repo` for. `home`: the
 * issue's home (#265; default `setIssueHome`'s): issues are read there, the code repo stays the
 * current folder's, and a `--repo` (only ever the home itself, `verbIssue`) moves nothing.
 * @param {Flags} flags @param {string} [cwd] @param {string} [verb] @param {string | null} [home]
 * @returns {VerbRepos} */
export function verbRepos(flags, cwd = process.cwd(), verb = cliVerb(), home = issueHome) {
  const f = home ? { ...flags, repo: undefined } : flags;
  const flagRepo = str(f.repo);
  if (flagRepo) return flagRepos(flagRepo, cwd, findConfig(cwd), verb);
  const config = findConfig(cwd);
  const asBefore = issuesRepoAsBefore(f, cwd, config);
  const github = projectGithub(cwd, config);
  const code = github?.issuesRepo ? resolveCodeRepo(f, cwd, config) : asBefore;
  return { code, issues: home ?? asBefore, form: issueRefForm({ codeRepo: code, github }) };
}

/** The verbs that write to the code side or bind an issue to code (#140). */
export const CODE_VERBS = new Set(["commit", "pr", "branch", "push-check", "promote", "deploy-check", "cleanup", "worktree"]); // prettier-ignore

/** The verb this process runs, as typed: `commit`, `pr`, `pr merge`, `branch sync`… ("" when none).
 * @param {string[]} [argv] the words after the script @returns {string} */
export function cliVerb(argv = process.argv.slice(2)) {
  const [verb = "", sub = ""] = argv;
  return (verb === "pr" || verb === "branch") && /^[a-z]/.test(sub) ? `${verb} ${sub}` : verb;
}

/** THE one rule of what `--repo X` may move (#140); `verbRepos` and `resolveCodeRepo` both ask it.
 * One-repo project (no `github.issuesRepo`, or it is the code repo): X is both repos, `hash`, as
 * before. Two-repo project: for a verb outside `CODE_VERBS` X is the issues repo only (the code
 * repo and the `words` form stay); a code verb accepts only X = the code repo it uses anyway, and
 * any other X THROWS, before the verb runs git or writes anything.
 * @param {string} flagRepo @param {string} cwd @param {FoundConfig | undefined} config
 * @param {string} verb @returns {VerbRepos} */
export function flagRepos(flagRepo, cwd, config, verb) {
  const c = config === undefined ? findConfig(cwd) : config;
  const github = projectGithub(cwd, c);
  const issuesRepo = github?.issuesRepo;
  /** @type {VerbRepos} */
  const asBefore = { code: flagRepo, issues: flagRepo, form: "hash" };
  if (!issuesRepo) return asBefore;
  const where = `this project keeps issues in ${issuesRepo} and code in`;
  /** @type {string} */ let code;
  try {
    code = resolveCodeRepo({}, cwd, c);
  } catch (e) {
    throw new Error(`${where} a repo that could not be read (${e instanceof Error ? e.message : String(e)}), so --repo ${flagRepo} cannot be checked; run inside the code repo without --repo.`, { cause: e }); // prettier-ignore
  }
  if (!issuesRepoDiffers({ codeRepo: code, issuesRepo })) return asBefore;
  const form = issueRefForm({ codeRepo: code, github });
  if (!CODE_VERBS.has(verb.split(" ")[0] ?? "")) return { code, issues: flagRepo, form };
  if (!issuesRepoDiffers({ codeRepo: code, issuesRepo: flagRepo }))
    return { code, issues: issuesRepo, form };
  throw new Error(
    `${where} ${code}; --repo cannot move a ${verb || "code action"}; drop the flag.`,
  );
}

// gh identity switch — a project that authenticates as its own GitHub account (not the human's
// default) pins it in .issuekit.json, so every write lands as that identity.
//
// FAIL CLOSED for anything that writes. A pinned identity that could not be activated used to be
// ignored (`allowFail`), which meant the comment, issue or PR quietly landed under whatever
// account happened to be logged in — wrong audit trail, possibly wrong permissions, and
// unrecoverable once posted. A read may proceed with a warning; a write may not.
/** @typedef {{ path?: string, dir?: string, cfg?: IssuekitConfig } | null} GivenConfig */

/** The `.issuekit.json` `ghUser` to switch to, or undefined. A project whose settings carry a
 * `github` block (#140) is never switched: the process already carries that user's token
 * (GH_TOKEN), and the machine's active account stays as it is.
 * @param {GivenConfig | undefined} config @param {string | undefined} cwd */
function pinnedUser(config, cwd) {
  const dir = cwd ?? config?.dir ?? process.cwd();
  const c = config === undefined ? findConfig(dir) : config;
  if (projectGithub(dir, c && { ...c, dir: c.dir ?? dir })) return undefined;
  return c?.cfg?.ghUser;
}

/** `config`: the config whose `ghUser` counts (null: none); omitted, the one `findConfig()`
 * finds from `cwd`, read only when `flags.user` is not given. `cwd`: where the project's settings
 * are looked up (default `config.dir`, else the process cwd). `gh`: the gh runner.
 * @param {Flags} flags
 * @param {{ mutating?: boolean, config?: GivenConfig, gh?: typeof gh, cwd?: string }} [opts] */
export function maybeSwitchUser(flags, { mutating = true, config, gh: ghFn = gh, cwd } = {}) {
  const user = str(flags.user) ?? pinnedUser(config, cwd);
  if (!user) return;
  const sw = ghFn(["auth", "switch", "--user", user], { allowFail: true });
  if (sw.status === 0) return;
  const active = ghFn(["api", "user", "-q", ".login"], { allowFail: true });
  const now = active.status === 0 && active.out ? active.out : "the active account";
  if (!mutating) {
    console.error(`issuekit: warning — could not switch to ${user}; reading as ${now}`);
    return;
  }
  throw new Error(
    `pinned gh identity "${user}" could not be activated (${sw.err || "gh auth switch failed"}) — ` +
      `a write would land as ${now}. Run \`gh auth login --user ${user}\`, or pass --user explicitly.`,
  );
}

/** Verbs that never reach GitHub (`fingerprint` hashes the local diff): the binding is still
 * checked, but no identity is installed for them. */
export const LOCAL_VERBS = new Set(["fingerprint"]);

/** THE CLI's entry step (#140), before any flag decides anything: the project's GitHub binding at
 * `cwd` is read (a broken manifest, settings file or block THROWS, whatever `--repo` says); with a
 * block, `--user` other than its user is refused and an equal one dropped (no `gh auth switch`);
 * then, unless `verb` is local, `env` is made to carry that user's token when its marker is absent
 * or names another user (a shell the project server did not start), and a stale one is removed
 * when there is no block. A failed token lookup throws its message. `run`: the gh runner.
 * @param {string} verb @param {Flags} flags
 * @param {{ cwd?: string, env?: Record<string, string | undefined>, run?: import("../core/gh-token.js").GhRun }} [opts] */
export function enterProjectIdentity(
  verb,
  flags,
  { cwd = process.cwd(), env = process.env, run: ghRun } = {},
) {
  // prettier-ignore
  const ctx = resolveGithubContext(cwd, { config: () => null });
  const github = ctx.github;
  const flagUser = str(flags.user);
  if (github && flagUser !== undefined) {
    if (flagUser !== github.user)
      throw new Error(`this project's GitHub user is \`${github.user}\`; --user cannot change it; drop the flag`); // prettier-ignore
    delete flags.user;
  }
  if (LOCAL_VERBS.has(verb) || installedUser(env) === github?.user) return;
  const projectDir = ctx.settingsDir ?? cwd;
  applyProjectGithubIdentity({ projectDir, env, readSettings: () => github, ...(ghRun ? { run: ghRun } : {}) }); // prettier-ignore
}

/** The path `tmpFile` writes for `name` (known before anything is written). @param {string} name */
export const tmpPath = (name) => join(tmpdir(), `issuekit-${name}-${process.pid}.md`);

/** @param {string} name @param {string} body */
export const tmpFile = (name, body) => {
  const p = tmpPath(name);
  writeFileSync(p, body);
  return p;
};

export const agentName = () => process.env.ISSUEKIT_AGENT ?? process.env.USER ?? "agent";

export const shortHead = () => git(["rev-parse", "--short", "HEAD"]) || "no-git";

export const nowIso = () => new Date().toISOString();

// ── branch & PR conventions (the tool carries the convention; agents pass a number) ──
// .issuekit.json keys: branchPrefix (default "fix"), mergeMethod (squash|merge|rebase; default
// squash), deployWorkflow (for deploy-check). `base` and `prodBranch` are IGNORED: branch names
// come only from the `waysOfWorking` block of `.xenomoon/settings.json` (#124).
export const cfgOf = () => findConfig()?.cfg ?? {};

/** @param {string} s */
export const indent = (s) =>
  s
    .split("\n")
    .map((l) => "  | " + l)
    .join("\n");

/** @param {string} t */
export const slugify = (t) =>
  String(t)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");

// Countable token-audit markers: one line per deterministic op that replaces what used to be a
// whole agent dispatch (ids pr-plumb-cli, commit-push-cli in `.claude/token-audits/history.json`).
// The `op=` suffix is what separates a real fire from a prose mention of the marker in a doc.
/** @param {string} policy @param {string} op */
export const mark = (policy, op) => {
  console.log(`policy:"${policy}" op=${op}`);
};
/** @param {string} op */
export const plumbMark = (op) => {
  mark("pr-plumb-cli", op);
};
