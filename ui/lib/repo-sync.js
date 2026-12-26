// Bring the owner's working branches level with the remote after an install (#151 row 12).
//
// For each repo of the project (each child of a workspace, ui/lib/workspace.js, else the project
// itself): `git fetch <remote>`, then the checked-out branch, main and develop are fast-forwarded
// when they are only behind and clean. Every other branch is left alone. A branch that cannot be
// brought level (ahead, diverged, no upstream, local changes, a detached HEAD) or a failed fetch
// becomes an entry the owner has to see; nothing is ever reset, stashed, rebased or deleted.
//
// git behaviour relied on (measured on git 2.51.2):
// - `git fetch . <upstream ref>:refs/heads/<b>` moves a branch that is NOT checked out, and refuses a
//   non-fast-forward and the checked-out branch ("refusing to fetch into branch … checked out").
// - the checked-out branch is moved with `git merge --ff-only <upstream>` (refuses anything else).
// - on a detached HEAD `git symbolic-ref -q --short HEAD` exits 1 and prints nothing.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import path from "node:path";
import { runGit } from "./git-identity.facts.js";
import { projectBranchFacts } from "./git-branches.js";
import { readWaysOfWorking } from "./ways-of-working.js";
import { cwdGitEnv, loadWorkspace } from "./workspace.js";

/** @typedef {import("./git-identity.facts.js").GitRun} GitRun */
/** One branch (or repo) the owner has to see before the agent starts.
 * @typedef {{ repo: string, branch: string, state: "fetch-failed" | "not-a-repo" | "detached" |
 *   "no-upstream" | "ahead" | "diverged" | "dirty" | "ff-failed", detail: string }} SyncEntry */
/** @typedef {{ repo: string, branch: string, from: string, to: string }} SyncMove */

/** Where the install leaves the entries for the session start (row 13). */
export const SYNC_HOLD_FILE = path.join(".xenomoon", "sync-hold.json");

/** git without a prompt: a fetch that needs credentials fails instead of waiting for a terminal.
 * Run in the env of `cwdGitEnv`: the commit hook re-checks the hold (#279), and a GIT_DIR it set
 * must not make git read another repo. */
const ENV = { ...cwdGitEnv(), GIT_TERMINAL_PROMPT: "0" };

/** @param {GitRun} run @param {string} dir @param {string[]} args */
function git(run, dir, args) {
  const r = run("git", args, { cwd: dir, env: ENV });
  const err = r.stderr.trim().split("\n")[0] ?? "";
  return { ok: r.status === 0, status: r.status, out: r.stdout.trim(), err };
}

/** The remote to fetch: `origin` when it exists, else the first one, else null.
 * @param {GitRun} run @param {string} dir @returns {string | null} */
function fetchRemote(run, dir) {
  const names = git(run, dir, ["remote"]).out.split("\n").filter(Boolean);
  return names.includes("origin") ? "origin" : (names[0] ?? null);
}

/** The branches to keep level, in order, each once and only when it exists locally.
 * @param {GitRun} run @param {string} dir @param {string | null} current
 * @param {{ main: string | null, develop: string | null }} named @returns {string[]} */
function branchesToSync(run, dir, current, named) {
  const exists = (/** @type {string} */ b) =>
    git(run, dir, ["rev-parse", "--verify", "--quiet", `refs/heads/${b}`]).ok;
  const develop = named.develop ?? (exists("develop") ? "develop" : null);
  /** @type {string[]} */
  const out = [];
  for (const b of [current, named.main, develop])
    if (b && !out.includes(b) && exists(b)) out.push(b);
  return out;
}

/** One branch: fast-forward it when it is only behind (and clean, when checked out), else the
 * reason it was left alone. @param {GitRun} run @param {string} dir @param {string} b
 * @param {boolean} checkedOut
 * @returns {{ move?: { from: string, to: string }, state?: SyncEntry["state"], detail?: string }} */
function syncBranch(run, dir, b, checkedOut) {
  const up = git(run, dir, ["rev-parse", "--symbolic-full-name", `${b}@{upstream}`]);
  if (!up.ok || !up.out) return { state: "no-upstream", detail: "no upstream branch is set" };
  const counts = git(run, dir, ["rev-list", "--left-right", "--count", `${b}...${up.out}`]);
  const [ahead = 0, behind = 0] = counts.out.split(/\s+/).map(Number);
  const where = `${ahead} ahead, ${behind} behind ${up.out.replace(/^refs\/remotes\//, "")}`;
  if (checkedOut && git(run, dir, ["status", "--porcelain"]).out)
    return { state: "dirty", detail: `local changes; ${where}` };
  if (ahead > 0) return { state: behind > 0 ? "diverged" : "ahead", detail: where };
  if (behind === 0) return {};
  const from = git(run, dir, ["rev-parse", `refs/heads/${b}`]).out;
  const moved = checkedOut
    ? git(run, dir, ["merge", "--ff-only", "--quiet", up.out])
    : git(run, dir, ["fetch", "--quiet", ".", `${up.out}:refs/heads/${b}`]);
  if (!moved.ok) return { state: "ff-failed", detail: `${where}; ${moved.err}` };
  return { move: { from, to: git(run, dir, ["rev-parse", `refs/heads/${b}`]).out } };
}

/** One repo: fetch, then its working branches.
 * @param {GitRun} run @param {{ name: string, dir: string, main: string | null,
 *   develop: string | null }} repo @returns {{ entries: SyncEntry[], moves: SyncMove[] }} */
function syncRepo(run, repo) {
  const { name, dir } = repo;
  /** @type {SyncEntry[]} */
  const entries = [];
  /** @type {SyncMove[]} */
  const moves = [];
  if (!isRepoTop(run, dir))
    return { entries: [{ repo: name, branch: "", state: "not-a-repo", detail: dir }], moves };
  const remote = fetchRemote(run, dir);
  const fetched = remote ? git(run, dir, ["fetch", "--quiet", remote]) : null;
  if (!fetched?.ok) {
    const detail = remote ? `git fetch ${remote}: ${fetched?.err ?? "failed"}` : "no remote";
    return { entries: [{ repo: name, branch: "", state: "fetch-failed", detail }], moves };
  }
  const head = git(run, dir, ["symbolic-ref", "-q", "--short", "HEAD"]);
  const current = head.ok ? head.out : null;
  if (!current) {
    const sha = git(run, dir, ["rev-parse", "--short", "HEAD"]).out;
    entries.push({ repo: name, branch: "HEAD", state: "detached", detail: `detached at ${sha}` });
  }
  for (const b of branchesToSync(run, dir, current, repo)) {
    const r = syncBranch(run, dir, b, b === current);
    if (r.state) entries.push({ repo: name, branch: b, state: r.state, detail: r.detail ?? "" });
    if (r.move) moves.push({ repo: name, branch: b, ...r.move });
  }
  return { entries, moves };
}

/** A folder's real path as git prints its top-level (symlinks resolved), so a folder inside
 * ANOTHER repo is not read as a repo of its own. @param {string} dir @returns {string} */
const realTop = (dir) => realpathSync.native(dir);

/** `dir` exists and is the top of a git work tree of its own (not a folder inside another repo).
 * @param {GitRun} run @param {string} dir @returns {boolean} */
const isRepoTop = (run, dir) =>
  existsSync(dir) && git(run, dir, ["rev-parse", "--show-toplevel"]).out === realTop(dir);

/**
 * Fetch every repo of the project and fast-forward its working branches (see the file header).
 * `main` / `develop` come from the recorded way of working, else each repo's default branch
 * (projectBranchFacts) and `develop` only when it exists locally.
 * @param {string} projectDir @param {{ run?: GitRun }} [opts]
 * @returns {{ entries: SyncEntry[], moves: SyncMove[] }}
 */
export function syncRepos(projectDir, { run = runGit } = {}) {
  const facts = projectBranchFacts(projectDir);
  const ways = readWaysOfWorking(projectDir);
  const repos = facts.workspace
    ? facts.workspace.repos
    : [{ name: path.basename(projectDir), dir: projectDir, branch: facts.branch }];
  /** @type {{ entries: SyncEntry[], moves: SyncMove[] }} */
  const all = { entries: [], moves: [] };
  for (const r of repos) {
    const main = ways?.main ?? r.branch;
    const { entries, moves } = syncRepo(run, { ...r, main, develop: ways?.develop ?? null });
    all.entries.push(...entries);
    all.moves.push(...moves);
  }
  return all;
}

/** One printed line per entry. @param {SyncEntry} e @returns {string} */
export const holdLine = (e) =>
  `sync hold: ${e.repo}${e.branch ? ` ${e.branch}` : ""} — ${e.state} (${e.detail})`;

/** Write the entries to `<project>/.xenomoon/sync-hold.json`, or remove a stale file when there
 * are none. The whole content goes to a sibling temp file first, then one rename over the file, so
 * an interrupted write never leaves a half file (#279). @param {string} projectDir
 * @param {SyncEntry[]} entries */
export function recordSyncHold(projectDir, entries) {
  const file = path.join(projectDir, SYNC_HOLD_FILE);
  if (entries.length === 0) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify({ version: 1, entries }, null, 2)}\n`, { flag: "wx" });
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** The install's step: sync, record, and the lines to print (one per move and per entry).
 * @param {string} projectDir @param {{ run?: GitRun }} [opts] @returns {string[]} */
export function installSync(projectDir, opts) {
  const { entries, moves } = syncRepos(projectDir, opts);
  recordSyncHold(projectDir, entries);
  return [
    ...moves.map(
      (m) =>
        `sync: ${m.repo} ${m.branch} fast-forwarded ${m.from.slice(0, 7)}..${m.to.slice(0, 7)}`,
    ),
    ...entries.map(holdLine),
  ];
}

/** The hold the install left (row 13): null when there is none. A file that cannot be read or
 * parsed still holds (fails closed) with no entries, so the owner is asked all the same.
 * @param {string} projectDir @returns {{ file: string, entries: SyncEntry[] } | null} */
export function readSyncHold(projectDir) {
  const file = path.join(projectDir, SYNC_HOLD_FILE);
  if (!existsSync(file)) return null;
  try {
    const data = /** @type {unknown} */ (JSON.parse(readFileSync(file, "utf8")));
    const entries =
      data && typeof data === "object" ? /** @type {{ entries?: unknown }} */ (data).entries : null;
    return { file, entries: Array.isArray(entries) ? /** @type {SyncEntry[]} */ (entries) : [] };
  } catch {
    return { file, entries: [] };
  }
}

/** The local branch `b`: "present", "gone", or null when git could not tell (`--verify --quiet`
 * exits 1 for a ref that does not exist, 128 when the read itself fails).
 * @param {GitRun} run @param {string} dir @param {string} b @returns {"present" | "gone" | null} */
function branchState(run, dir, b) {
  const r = git(run, dir, ["rev-parse", "--verify", "--quiet", `refs/heads/${b}`]);
  return r.status === 0 ? "present" : r.status === 1 ? "gone" : null;
}

/** Commits of `b` ahead of and behind its upstream, read only; null when it has no upstream or
 * a read failed or printed no two counts. @param {GitRun} run @param {string} dir @param {string} b
 * @returns {{ ahead: number, behind: number } | null} */
function upstreamCounts(run, dir, b) {
  const up = git(run, dir, ["rev-parse", "--symbolic-full-name", `${b}@{upstream}`]);
  if (!up.ok || !up.out) return null;
  const c = git(run, dir, ["rev-list", "--left-right", "--count", `${b}...${up.out}`]);
  const m = c.ok ? /^(\d+)\s+(\d+)$/.exec(c.out) : null;
  return m ? { ahead: Number(m[1]), behind: Number(m[2]) } : null;
}

/** Whether the cause of stop `e` in the repo at `dir` is proven gone by a read-only check for its
 * kind (#279). A failed read, an unknown kind or a folder that is not its own repo proves nothing.
 * A fetch-failed stop asks `git ls-remote <remote>`, which writes nothing in the repo: it "exits
 * with status 0 to indicate it successfully talked with the remote repository" (git-ls-remote(1),
 * --exit-code); a failure or a timeout keeps the stop.
 * @param {GitRun} run @param {string} dir @param {SyncEntry} e @returns {boolean} */
function causeGone(run, dir, e) {
  const repo = isRepoTop(run, dir);
  if (e.state === "not-a-repo") return repo;
  if (!repo) return false;
  if (e.state === "fetch-failed") {
    const remote = fetchRemote(run, dir);
    return remote !== null && git(run, dir, ["ls-remote", "--quiet", remote]).ok;
  }
  if (e.state === "detached") return git(run, dir, ["symbolic-ref", "-q", "HEAD"]).ok;
  const b = typeof e.branch === "string" ? e.branch : "";
  return b !== "" && branchCauseGone(run, dir, e.state, b);
}

/** causeGone for a stop on local branch `b` (never ""). @param {GitRun} run @param {string} dir
 * @param {SyncEntry["state"]} state @param {string} b @returns {boolean} */
function branchCauseGone(run, dir, state, b) {
  if (state === "dirty") {
    // Untracked files asked for explicitly (status.showUntrackedFiles=no would hide them), and no
    // index refresh written (--no-optional-locks, git(1)).
    const st = git(run, dir, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all"]); // prettier-ignore
    return st.ok && st.out === "" && upstreamCounts(run, dir, b)?.ahead === 0;
  }
  if (state === "ff-failed") {
    const c = upstreamCounts(run, dir, b);
    return c?.ahead === 0 && c.behind === 0;
  }
  if (state !== "no-upstream" && state !== "ahead" && state !== "diverged") return false;
  const there = branchState(run, dir, b);
  return there === "gone" || (there === "present" && upstreamCounts(run, dir, b)?.ahead === 0);
}

/** The repos a stop can name in the project at `projectDir`: each child of its workspace by name,
 * else null (a lone project: every stop is the project's own, whatever name it was written with).
 * THROWS on a broken manifest. @param {string} projectDir @returns {Map<string, string> | null} */
function stopRepos(projectDir) {
  const ws = loadWorkspace(projectDir);
  return ws ? new Map(ws.repos.map((r) => [r.name, r.dir])) : null;
}

/**
 * The hold the install left, re-checked (#279): readSyncHold, after dropping each stop whose cause
 * a read-only check for its kind proves gone (causeGone), and a stop whose repo left the
 * workspace's repo list. The file is rewritten with the stops kept, or removed when none is. A file
 * that cannot be read, a manifest that cannot be read, a failed git read or a failed write keep
 * every stop as it was. It never adds a stop and never moves a branch. Every stop reader calls it.
 * @param {string} projectDir @param {{ run?: GitRun }} [opts]
 * @returns {{ file: string, entries: SyncEntry[] } | null}
 */
export function recheckSyncHold(projectDir, { run = runGit } = {}) {
  const held = readSyncHold(projectDir);
  // No entries: a file that could not be read (readSyncHold), never proof that a cause is gone.
  if (!held || held.entries.length === 0) return held;
  try {
    const repos = stopRepos(projectDir);
    const kept = held.entries.filter((e) => {
      if (!e || typeof e !== "object" || typeof e.repo !== "string") return true;
      const dir = repos ? repos.get(e.repo) : projectDir;
      return dir !== undefined && !causeGone(run, dir, e);
    });
    if (kept.length === held.entries.length) return held;
    recordSyncHold(projectDir, kept);
    return kept.length ? { file: held.file, entries: kept } : null;
  } catch {
    return held;
  }
}

/** The sync hold file that holds the agents of `projectDir`: the owner project's (`owner`, the
 * workspace root for a child repo, `ownerBoardDir`), else the project's own (a child repo's, if one
 * was left there); null when neither has one. Each is re-checked first (recheckSyncHold). The
 * commit hook and the publish tool read it here.
 * @param {string} projectDir @param {string} owner @returns {string | null} */
export function syncHoldFile(projectDir, owner) {
  return recheckSyncHold(owner)?.file ?? recheckSyncHold(projectDir)?.file ?? null;
}

/** The owner's go: remove the hold file. @param {string} projectDir @returns {boolean} whether
 * there was one */
export function clearSyncHold(projectDir) {
  const file = path.join(projectDir, SYNC_HOLD_FILE);
  const had = existsSync(file);
  rmSync(file, { force: true });
  return had;
}
