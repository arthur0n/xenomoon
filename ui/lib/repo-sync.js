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
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { runGit } from "./git-identity.facts.js";
import { projectBranchFacts } from "./git-branches.js";
import { readWaysOfWorking } from "./ways-of-working.js";

/** @typedef {import("./git-identity.facts.js").GitRun} GitRun */
/** One branch (or repo) the owner has to see before the agent starts.
 * @typedef {{ repo: string, branch: string, state: "fetch-failed" | "not-a-repo" | "detached" |
 *   "no-upstream" | "ahead" | "diverged" | "dirty" | "ff-failed", detail: string }} SyncEntry */
/** @typedef {{ repo: string, branch: string, from: string, to: string }} SyncMove */

/** Where the install leaves the entries for the session start (row 13). */
export const SYNC_HOLD_FILE = path.join(".xenomoon", "sync-hold.json");

/** git without a prompt: a fetch that needs credentials fails instead of waiting for a terminal. */
const ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0" };

/** @param {GitRun} run @param {string} dir @param {string[]} args */
function git(run, dir, args) {
  const r = run("git", args, { cwd: dir, env: ENV });
  return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr.trim().split("\n")[0] ?? "" };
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
  if (!existsSync(dir) || git(run, dir, ["rev-parse", "--show-toplevel"]).out !== realTop(dir))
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
 * are none. @param {string} projectDir @param {SyncEntry[]} entries */
export function recordSyncHold(projectDir, entries) {
  const file = path.join(projectDir, SYNC_HOLD_FILE);
  if (entries.length === 0) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ version: 1, entries }, null, 2)}\n`);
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

/** The sync hold file that holds the agents of `projectDir`: the owner project's (`owner`, the
 * workspace root for a child repo, `ownerBoardDir`), else the project's own (a child repo's, if one
 * was left there); null when neither has one. The commit hook and the publish tool read it here.
 * @param {string} projectDir @param {string} owner @returns {string | null} */
export function syncHoldFile(projectDir, owner) {
  return readSyncHold(owner)?.file ?? readSyncHold(projectDir)?.file ?? null;
}

/** The owner's go: remove the hold file. @param {string} projectDir @returns {boolean} whether
 * there was one */
export function clearSyncHold(projectDir) {
  const file = path.join(projectDir, SYNC_HOLD_FILE);
  const had = existsSync(file);
  rmSync(file, { force: true });
  return had;
}
