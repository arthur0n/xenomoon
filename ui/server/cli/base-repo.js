// The base repo of a code repo (#236): the repo a customer repo was copied from and takes its
// updates from. The owner names it once per code repo, by a click on the `base-repo` card
// (ui/server/mcp-tools/ask-tool.base-repo.js); the click writes it here (tasks-store.setup.js), as
// `baseRepo` in the project's `.xenomoon/settings.json`:
//
//   "baseRepo": { "<owner/name of the code repo, lowercase>": "<address>" | null }
//
// An address is the full git address (https, or ssh: `git@host:owner/name.git`, `ssh://…`), never
// one that carries a password or a token. `null` is the owner's "No base repo". A code repo with no
// key has not been asked. The workspace file and a git remote named `upstream` are only offered on
// the card; nothing reads them as the base repo. The issue tracker repo (`github.issuesRepo`) is
// never a key: only code repos are.
//
// Its second job, which commits belong to the base repo (slice 3 of #236), is at the end of this
// file; every reader of issue numbers in commits uses it.
import { spawnSync } from "node:child_process";
import { findWorkspace, githubSlug } from "../../lib/workspace.js";
import { issueKeysIn, resolveGithubContext } from "../../lib/github-context.js";
import { readProjectSetting, resolveProjectDir, writeProjectSettings } from "../../lib/project-settings.js"; // prettier-ignore
import { projectSettingsFile } from "../../lib/project-paths.js";
import { MAX_LABEL } from "../../lib/question-preset.js";

/** @typedef {import("../../lib/github-context.js").GithubContextDeps} GithubContextDeps */
/** What the settings say of one code repo: an address, the owner's "No base repo", or not asked.
 * @typedef {{ state: "set", address: string } | { state: "none" } | { state: "unasked" }} BaseRepo */
/** A code repo of the project: its `owner/name`, its folder, and the workspace file's `upstream`.
 * @typedef {{ repo: string, dir: string, upstream?: string }} CodeRepo */

/** The settings key. */
export const BASE_REPO_KEY = "baseRepo";
/** The card's button that records "No base repo" (null in the map). */
export const NO_BASE_REPO = "No base repo";

const REPO = /^[\w.-]+\/[\w.-]+$/;
// scp-like ssh: user@host:path. The user part has no `:` so it can carry no password.
const SCP = /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:(?!\/\/)[^\s:@]+$/;

/** Why `address` holds a character no git address needs, or "". @param {string} address */
function badCharacter(address) {
  if (/\s/.test(address) || [...address].some((c) => c.charCodeAt(0) < 32))
    return "it holds whitespace or a control character";
  // A query string or a fragment may carry a token (`?access_token=…`); a git address needs neither.
  if (/[?#]/.test(address)) return "it carries a query string or a fragment";
  return "";
}

/** Why `address` is no base repo address, or "" when it is one: https or ssh only, no password
 * or token in it, no whitespace, at most MAX_LABEL characters (the card's button is the address).
 * @param {unknown} address @returns {string} */
export function baseRepoProblem(address) {
  if (typeof address !== "string" || !address) return "no address";
  const bad = badCharacter(address);
  if (bad) return bad;
  if (address.length > MAX_LABEL) return `it is longer than ${MAX_LABEL} characters`;
  if (SCP.test(address)) return "";
  /** @type {URL} */
  let url;
  try {
    url = new URL(address);
  } catch {
    return "it is not an https or ssh address";
  }
  if (url.protocol !== "https:" && url.protocol !== "ssh:")
    return `scheme ${url.protocol} is refused: https or ssh only`;
  if (url.password) return "it carries a password";
  if (url.protocol === "https:" && url.username) return "it carries a user name or token";
  if (!url.hostname || url.pathname.length < 2) return "it names no host and repo";
  return "";
}

/** The settings key of a code repo (`owner/name`, lowercase: GitHub names ignore case), or null.
 * @param {string} codeRepo @returns {string | null} */
const keyOf = (codeRepo) => (REPO.test(codeRepo) ? codeRepo.toLowerCase() : null);

/** The folder whose settings hold `baseRepo`: the workspace root when `projectDir` is in a
 * workspace, else the project folder (the board's folder, ownerBoardDir). A linked git worktree
 * (an issue tree, a sibling folder) is read as its main checkout first (resolveProjectDir), so its
 * settings are the project's. THROWS on a broken manifest.
 * @param {string} projectDir @returns {string} */
export function baseRepoSettingsDir(projectDir) {
  const dir = resolveProjectDir(projectDir) || projectDir;
  return findWorkspace(dir)?.root ?? dir;
}

/** The recorded `baseRepo` map. THROWS, naming the file, when the value is there but broken (not
 * an object, an entry that is no valid address and not null): a base repo that cannot be read
 * must stop the caller, never read as "not asked".
 * @param {string} settingsDir @returns {Record<string, string | null>} */
function recorded(settingsDir) {
  const raw = readProjectSetting(settingsDir, BASE_REPO_KEY);
  if (raw === undefined) return {};
  /** @param {string} why @returns {never} */
  const fail = (why) => {
    throw new Error(`${projectSettingsFile(settingsDir)}: "${BASE_REPO_KEY}" ${why}`);
  };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw))
    return fail("is not an object of code repo → address");
  const map = /** @type {Record<string, unknown>} */ (raw);
  for (const [k, v] of Object.entries(map)) {
    if (keyOf(k) !== k) fail(`has a key "${k}" that is no lowercase owner/name`);
    if (v !== null && baseRepoProblem(v)) fail(`of ${k} is refused: ${baseRepoProblem(v)}`);
  }
  return /** @type {Record<string, string | null>} */ (map);
}

/** What the settings in `settingsDir` say of the code repo `codeRepo`. THROWS on a broken value
 * (see recorded) or a code repo that is not `owner/name`.
 * @param {string} settingsDir @param {string} codeRepo @returns {BaseRepo} */
export function readBaseRepo(settingsDir, codeRepo) {
  const key = keyOf(codeRepo);
  if (!key) throw new Error(`base repo: "${codeRepo}" is not owner/name`);
  const map = recorded(settingsDir);
  if (!Object.hasOwn(map, key)) return { state: "unasked" };
  const v = map[key];
  return typeof v === "string" ? { state: "set", address: v } : { state: "none" };
}

/** Record the owner's answer for `codeRepo`: an address, or null for "No base repo". The ONE
 * writer of `baseRepo`; only the owner's click on the card calls it (tasks-store.setup.js). Other
 * code repos' answers and every other setting are kept. "" when written, else why not.
 * @param {string} settingsDir @param {string} codeRepo @param {string | null} address
 * @returns {string} */
export function writeBaseRepo(settingsDir, codeRepo, address) {
  const key = keyOf(codeRepo);
  if (!key) return `"${codeRepo}" is not owner/name`;
  if (address !== null && baseRepoProblem(address))
    return `the address is refused: ${baseRepoProblem(address)}`;
  /** @type {Record<string, string | null>} */
  let map;
  try {
    map = recorded(settingsDir);
  } catch (e) {
    return /** @type {Error} */ (e).message;
  }
  const ok = writeProjectSettings(settingsDir, { [BASE_REPO_KEY]: { ...map, [key]: address } });
  return ok ? "" : `${projectSettingsFile(settingsDir)} could not be written`;
}

/** `git -C dir remote get-url <name>`, or null. @param {string} dir @param {string} name */
function remoteUrl(dir, name) {
  const r = spawnSync("git", ["-C", dir, "remote", "get-url", name], {
    encoding: "utf8",
    timeout: 5000,
    env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))),
  });
  return r.status === 0 ? r.stdout.trim() || null : null;
}

/** `owner/name` of the checkout at `dir` from its `origin` remote (GitHub only), or null.
 * @param {string} dir */
export const originRepo = (dir) => {
  const url = remoteUrl(dir, "origin");
  return url ? githubSlug(url) : null;
};

/** The project's code repos: each workspace child whose repo is known, else the one code repo of
 * the project folder; none when no repo is known. The repo of each is resolved like issuekit does
 * (github-context.js; `remoteRepo` defaults to the checkout's origin). Never the issue tracker
 * repo. THROWS on a broken manifest, settings file or `.issuekit.json`.
 * @param {string} projectDir @param {GithubContextDeps} deps @returns {CodeRepo[]} */
export function codeRepos(projectDir, deps) {
  const d = { remoteRepo: originRepo, ...deps };
  const ws = findWorkspace(projectDir);
  if (!ws) {
    const ctx = resolveGithubContext(projectDir, d);
    return ctx.codeRepo ? [{ repo: ctx.codeRepo, dir: ctx.codeDir ?? projectDir }] : [];
  }
  /** @type {CodeRepo[]} */
  const out = [];
  for (const child of ws.repos) {
    const repo = resolveGithubContext(child.dir, d).codeRepo;
    if (repo) out.push({ repo, dir: child.dir, ...(child.upstream ? { upstream: child.upstream } : {}) }); // prettier-ignore
  }
  return out;
}

/** The addresses the card offers for a code repo, each once and each a valid address: the
 * workspace file's `upstream`, then the checkout's git remote named `upstream`. Suggestions only.
 * @param {CodeRepo} code @returns {string[]} */
export function baseRepoCandidates(code) {
  const found = [code.upstream, remoteUrl(code.dir, "upstream")];
  /** @type {string[]} */
  const out = [];
  for (const a of found) if (a && !baseRepoProblem(a) && !out.includes(a)) out.push(a);
  return out;
}

// ---- Which commits belong to the base repo (#236 slice 3) ----
// An update merge is the commit `issuekit commit` makes of a base repo update: two parents, and the
// mark `Base-commit: <its second parent>` as the last line of its message (withBaseMark). THE rule:
// the base repo's commits are the commits reachable from the second parent of an update merge and
// not from its first; the merge itself is ours. Only OUR update merges count: a marked merge that
// an update merge brought is the base repo's own history, never ours (ourUpdateMerges). It is read from the history alone (no network, no
// settings): a repo that never took an update has no marked merge, so every reader reads as before.
// A mark that names no second parent, or git that cannot be read, is unreadable: the reader stops.
// The one reader of issue numbers in commits, citedIssues (issuekit-push.js), skips the commits
// marked `base` here (markBase, markBaseSteps) or by a given membership (baseByAncestry).

/** The mark's key. */
export const BASE_MARK = "Base-commit";
const MARK_LINE = new RegExp(`^${BASE_MARK}: ([0-9a-f]{40})\\s*$`, "m");

/** An update merge: its sha, its first parent (ours) and its second (the base commit).
 * @typedef {{ sha: string, first: string, base: string }} UpdateMerge */
/** A commit as a reader of issue numbers sees it; `base`: it belongs to the base repo.
 * @typedef {{ sha: string, subject: string, base?: boolean }} LoggedCommit */
/** A git call of the steps and its answer (outside-landing.js's GitCall and GitResult).
 * @typedef {{ repo: string, args: string[] }} GitAsk
 * @typedef {{ status: number | null, out: string, err?: string }} GitAnswer */
/** @template T @typedef {Generator<GitAsk, T, GitAnswer>} GitSteps */

/** `message` with the mark of the update whose base commit is `base` as its last line.
 * @param {string} message @param {string} base */
export const withBaseMark = (message, base) => `${message.trimEnd()}\n\n${BASE_MARK}: ${base}`;

/** The update merge `c` is; null when it is no merge or carries no mark. THROWS when a merge
 * carries a mark that is not its second parent: which commits are the base repo's is unreadable.
 * @param {{ sha: string, parents: string[], message: string }} c @returns {UpdateMerge | null} */
export function updateMergeOf(c) {
  const m = MARK_LINE.exec(c.message);
  if (!m || c.parents.length < 2) return null;
  const [first = "", base = ""] = c.parents;
  if (c.parents.length !== 2 || base !== m[1])
    throw new Error(`merge ${c.sha.slice(0, 7)} carries "${BASE_MARK}: ${m[1]?.slice(0, 7)}" but its second parent is ${base.slice(0, 7)}: which commits belong to the base repo cannot be read`); // prettier-ignore
  return { sha: c.sha, first, base };
}

/** Whether `a` and `b` name one commit (a short sha is a prefix). @param {string} a @param {string} b */
const same = (a, b) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));

/** THE guard of the rule, for every reader: of the marked merges, only OUR update merges count,
 * never a marked merge that an update merge brought (it is the base repo's own history: a base repo
 * that itself takes updates carries such marks, and its mark would name our commits as its base).
 * `brings(m, sha)`: `sha` is reachable from `m`'s second parent and not from its first.
 * @param {UpdateMerge[]} merges @param {(m: UpdateMerge, sha: string) => boolean} brings
 * @returns {UpdateMerge[]} */
export const ourUpdateMerges = (merges, brings) =>
  merges.filter((m) => !merges.some((x) => x !== m && !same(x.sha, m.sha) && brings(x, m.sha)));

/** THE rule by ancestry, for a reader with no local history (GitHub): `sha` is the base repo's
 * when one of our update merges (ourUpdateMerges) has a second parent that contains it and a first
 * that does not. `merges` is read at each call (a reader may still be adding to it).
 * `contains(sha, head)` THROWS when it cannot be read. @param {UpdateMerge[]} merges
 * @param {(sha: string, head: string) => boolean} contains @returns {(sha: string) => boolean} */
export function baseByAncestry(merges, contains) {
  /** @param {UpdateMerge} m @param {string} sha */
  const brings = (m, sha) => !same(m.sha, sha) && contains(sha, m.base) && !contains(sha, m.first);
  return (sha) => ourUpdateMerges(merges, brings).some((m) => brings(m, sha));
}

/** Whether `subject` cites any issue, in either form, a repo key `(x#N)` included (#265: as
 * citedIssues reads it). @param {string} subject */
const citesAny = (subject) =>
  issueKeysIn(subject, "hash").length > 0 || issueKeysIn(subject, "words").length > 0;

/** @param {GitAnswer} r @param {string} what @returns {string} */
function mustOut(r, what) {
  if (r.status === 0) return r.out;
  throw new Error(`${what} failed (${(r.err ?? "").trim() || `exit ${r.status}`}): which commits belong to the base repo cannot be read`); // prettier-ignore
}

/** OUR update merges of `revs` (git log revisions; ourUpdateMerges), as steps. THROWS when
 * unreadable. Also read by promote (#236 slice 4): a range with one brings base commits and lands
 * only as a real merge. @param {string} repo @param {string[]} revs
 * @returns {GitSteps<UpdateMerge[]>} */
export function* updateMergesSteps(repo, revs) {
  return (yield* updateMergeSetsSteps(repo, revs, false)).merges;
}

/** Our update merges of `revs` and the commits they bring (THE rule: per merge `rev-list <base>
 * ^<first>`), as steps. The commits are read when `needBase`, or when two or more merges are marked
 * (ourUpdateMerges needs them); else `base` is empty. THROWS when unreadable.
 * @param {string} repo @param {string[]} revs @param {boolean} needBase
 * @returns {GitSteps<{ merges: UpdateMerge[], base: string[] }>} */
export function* updateMergeSetsSteps(repo, revs, needBase) {
  const marked = yield* markedMergesSteps(repo, revs);
  if (!needBase && marked.length < 2) return { merges: marked, base: [] };
  /** @type {Map<string, string[]>} */ const brought = new Map();
  for (const m of marked) {
    const out = mustOut(yield { repo, args: ["rev-list", m.base, `^${m.first}`, "--"] }, `git rev-list ${m.base.slice(0, 7)}`); // prettier-ignore
    brought.set(m.sha, out.split("\n").filter(Boolean));
  }
  const merges = ourUpdateMerges(marked, (x, sha) => (brought.get(x.sha) ?? []).some((b) => same(b, sha))); // prettier-ignore
  return { merges, base: merges.flatMap((m) => brought.get(m.sha) ?? []) };
}

/** Every marked merge of `revs`, ours or not, as steps. THROWS when unreadable.
 * @param {string} repo @param {string[]} revs @returns {GitSteps<UpdateMerge[]>} */
function* markedMergesSteps(repo, revs) {
  const format = "--format=%H%x00%P%x00%B%x1e";
  const args = ["log", "--merges", format, "-E", `--grep=^${BASE_MARK}: [0-9a-f]{40}`, ...revs, "--"]; // prettier-ignore
  const out = mustOut(yield { repo, args }, `git log ${revs.join(" ")}`);
  /** @type {UpdateMerge[]} */ const merges = [];
  for (const rec of out.split("\x1e")) {
    const [sha = "", parents = "", message = ""] = rec.replace(/^\s+/, "").split("\0");
    const m = sha ? updateMergeOf({ sha, parents: parents.split(" ").filter(Boolean), message }) : null; // prettier-ignore
    if (m) merges.push(m);
  }
  return merges;
}

/**
 * `commits` (read from `revs` in `repo`), each marked `base` when it belongs to the base repo, as
 * steps. Only a commit that cites an issue in either form is looked up, and git is read only when
 * one does: the update merges of `revs`, then per merge `rev-list <base> ^<first>` (THE rule), of
 * our update merges only (ourUpdateMerges).
 * THROWS when unreadable. @template {LoggedCommit} C @param {string} repo @param {C[]} commits
 * @param {string[]} revs @returns {GitSteps<C[]>} */
export function* markBaseSteps(repo, commits, revs) {
  const citing = commits.filter((c) => citesAny(c.subject));
  if (!citing.length) return commits;
  const { base } = yield* updateMergeSetsSteps(repo, revs, true);
  if (!base.length) return commits;
  const full = new Set(base);
  const isBase = (/** @type {string} */ sha) => full.has(sha) || base.some((b) => same(b, sha));
  return commits.map((c) => (citing.includes(c) && isBase(c.sha) ? { ...c, base: true } : c));
}

/** Run git steps with a git that answers `{ status, out, err }` (issuekit-checkout.js GIT_RUN).
 * @template T @param {GitSteps<T>} steps @param {(args: string[]) => GitAnswer} git @returns {T} */
export function runGitSteps(steps, git) {
  let r = steps.next();
  while (!r.done) r = steps.next(git(r.value.args));
  return r.value;
}

/** markBaseSteps with a synchronous git. THROWS when unreadable.
 * @template {LoggedCommit} C @param {(args: string[]) => GitAnswer} git @param {C[]} commits
 * @param {string[]} revs @returns {C[]} */
export const markBase = (git, commits, revs) => runGitSteps(markBaseSteps("", commits, revs), git);
