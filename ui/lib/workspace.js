/** The multi-repo workspace manifest (#36) and the per-repo resolver (#37).
 *
 * A bound projectDir can be a plain PARENT folder holding several git repos. The parent says so
 * with `<parent>/.xenomoon/workspace.json` — a LOCAL file of the bound folder, never shipped in a
 * pack and never written inside the framework repo. Format: plugin/docs/workspace-manifest.md.
 *
 *   { "version": 1,
 *     "repos": [ { "name": "acme-api", "path": "acme-api",
 *                  "remote": "git@github.com:acme-co/acme-api.git",
 *                  "upstream": "…optional…", "mirror": "…optional…" } ] }
 *
 * Node builtins only (same rule as branch-doctrine.js): issuekit, the hooks' node helpers and the
 * spine all load this, and none of them may drag in `config.js`.
 */
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { realPathOr } from "./project-paths.js";
import { worktreeChild } from "./linked-worktrees.js";
import { runGit } from "./git-identity.facts.js";

export const WORKSPACE_FILE = path.join(".xenomoon", "workspace.json");

/** @typedef {{ name: string, path: string, remote: string, upstream?: string, mirror?: string }} WorkspaceRepo */
/** @typedef {{ version: 1, repos: WorkspaceRepo[] }} WorkspaceManifest */
/** A loaded workspace: the parent folder, the manifest file, and the repos with absolute dirs.
 * @typedef {{ root: string, file: string, manifest: WorkspaceManifest,
 *   repos: (WorkspaceRepo & { dir: string })[] }} Workspace */

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const KEYS = new Set(["name", "path", "remote", "upstream", "mirror"]);

/** Field-level problems of one repo entry. @param {Record<string, unknown>} repo @param {string} at
 * @returns {string[]} */
function fieldErrors(repo, at) {
  /** @type {string[]} */
  const errors = [];
  for (const k of Object.keys(repo)) if (!KEYS.has(k)) errors.push(`${at}: unknown key "${k}"`);
  for (const k of ["name", "path"])
    if (typeof repo[k] !== "string" || !String(repo[k]).trim())
      errors.push(`${at}.${k} must be a non-empty string`);
  // An empty or absent remote is allowed (#279): the repo is then found from its own
  // .issuekit.json or its git remote (repoInOrder).
  if (repo.remote !== undefined && typeof repo.remote !== "string")
    errors.push(`${at}.remote, when set, must be a string`);
  for (const k of ["upstream", "mirror"])
    if (repo[k] !== undefined && (typeof repo[k] !== "string" || !String(repo[k]).trim()))
      errors.push(`${at}.${k}, when set, must be a non-empty string`);
  if (typeof repo.name === "string" && repo.name && !NAME.test(repo.name))
    errors.push(`${at}.name "${repo.name}" has unsafe characters`);
  return errors;
}

/** Path problems of one repo entry against the paths seen so far (pushes its own).
 * @param {string} raw @param {string} at @param {string[]} paths @returns {string[]} */
function pathErrors(raw, at, paths) {
  const p = path.posix.normalize(raw.replace(/\\/g, "/")).replace(/\/$/, "");
  if (path.isAbsolute(raw) || p === "." || p === ".." || p.startsWith("../"))
    return [`${at}.path "${raw}" must be a relative path inside the parent folder`];
  // Nested children would make repoFor() ambiguous — the manifest lists siblings only.
  const clash = paths.find((q) => q === p || q.startsWith(`${p}/`) || p.startsWith(`${q}/`));
  paths.push(p);
  return clash ? [`${at}.path "${raw}" overlaps "${clash}"`] : [];
}

/** Every problem with a parsed manifest, as human-readable lines; empty = valid.
 * @param {unknown} m @returns {string[]} */
export function validateManifest(m) {
  if (!m || typeof m !== "object" || Array.isArray(m)) return ["manifest must be a JSON object"];
  const obj = /** @type {Record<string, unknown>} */ (m);
  /** @type {string[]} */
  const errors = [];
  if (obj.version !== 1) errors.push(`version must be 1 (got ${JSON.stringify(obj.version)})`);
  if (!Array.isArray(obj.repos) || obj.repos.length === 0)
    return [...errors, "repos must be a non-empty array"];
  /** Each name seen, by its lower-cased form (a repo key `x#12` reads the name case-blind, #265).
   * @type {Map<string, string>} */
  const names = new Map();
  /** @type {string[]} */
  const paths = [];
  /** @type {unknown[]} */ (obj.repos).forEach((r, i) => {
    const at = `repos[${i}]`;
    if (!r || typeof r !== "object" || Array.isArray(r)) {
      errors.push(`${at} must be an object`);
      return;
    }
    const repo = /** @type {Record<string, unknown>} */ (r);
    errors.push(...fieldErrors(repo, at));
    if (typeof repo.name === "string") {
      const seen = names.get(repo.name.toLowerCase());
      if (seen === repo.name) errors.push(`${at}.name "${repo.name}" is a duplicate`);
      else if (seen !== undefined)
        errors.push(`${at}.name "${repo.name}" and "${seen}" differ only in letter case, and an issue key reads repo names case-blind: rename one of them`); // prettier-ignore
      else names.set(repo.name.toLowerCase(), repo.name);
    }
    if (typeof repo.path === "string" && repo.path.trim())
      errors.push(...pathErrors(repo.path, at, paths));
  });
  return errors;
}

/** Read and validate one manifest file wherever it lives. THROWS on bad JSON or a bad shape.
 * @param {string} file @returns {WorkspaceManifest} */
export function readManifest(file) {
  /** @type {unknown} */
  let parsed;
  try {
    parsed = /** @type {unknown} */ (JSON.parse(readFileSync(file, "utf8")));
  } catch (e) {
    throw new Error(`workspace manifest ${file} is not valid JSON`, { cause: e });
  }
  const errors = validateManifest(parsed);
  if (errors.length)
    throw new Error(`workspace manifest ${file} is invalid:\n  - ${errors.join("\n  - ")}`);
  const m = /** @type {WorkspaceManifest} */ (parsed);
  return { ...m, repos: m.repos.map((r) => ({ ...r, remote: r.remote ?? "" })) }; // absent = ""
}

/** Load and validate `<root>/.xenomoon/workspace.json`. Returns null when the file is absent;
 * THROWS (loud) when it is present but unreadable or invalid — a half-read manifest must never
 * silently degrade into "not a workspace".
 * @param {string} root @returns {Workspace | null} */
export function loadWorkspace(root) {
  const file = path.join(root, WORKSPACE_FILE);
  if (!existsSync(file)) return null;
  const manifest = readManifest(file);
  return {
    root,
    file,
    manifest,
    repos: manifest.repos.map((r) => ({ ...r, dir: path.resolve(root, r.path) })),
  };
}

/** Walk UP from `start` to the nearest folder holding a workspace manifest.
 * @param {string} [start] @returns {Workspace | null} */
export function findWorkspace(start = process.cwd()) {
  let dir = path.resolve(start);
  for (;;) {
    const ws = loadWorkspace(dir);
    if (ws) return ws;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** The folder whose `.xenomoon/tasks.json` holds the owner's answers: the workspace root when
 * `dir` is inside a workspace, else `dir`. The one resolver of the server's board (tasks-store),
 * the contract's read (issuekit-record `boardFile`) and the edit gates' protection base. THROWS on
 * an invalid manifest (loud, like `findWorkspace`); `lenient` returns `dir` instead — the gates
 * still protect `dir` and must not fail open on a broken manifest.
 * @param {string} dir @param {{ lenient?: boolean }} [opts] @returns {string} */
export function ownerBoardDir(dir, { lenient = false } = {}) {
  try {
    return findWorkspace(dir)?.root ?? dir;
  } catch (e) {
    if (lenient) return dir;
    throw e;
  }
}

/** Resolve symlinks where the path exists (macOS /var → /private/var), else `p` made absolute.
 * @param {string} p @returns {string} */
const real = (p) => realPathOr(p, (x) => path.resolve(x));

/** Which child repo of the workspace `p` belongs to, or null (the parent itself, or outside).
 * @param {Workspace} ws @param {string} p @returns {(WorkspaceRepo & { dir: string }) | null} */
export function repoFor(ws, p) {
  const target = real(p);
  for (const r of ws.repos) {
    const dir = real(r.dir);
    if (target === dir || target.startsWith(dir + path.sep)) return r;
  }
  return null;
}

/** The only child of the workspace: the repo when the manifest lists exactly one, else null
 * (two or more: which one is meant is not known, and nothing guesses it).
 * @param {Workspace} ws @returns {(WorkspaceRepo & { dir: string }) | null} */
export function onlyChild(ws) {
  return ws.repos.length === 1 ? (ws.repos[0] ?? null) : null;
}

/** Why `child` cannot be the code folder a verb moves into from the parent, or "" when it can. It
 * must exist; its REAL path must be inside the parent's (a link out takes the verb, and every
 * settings lookup from its cwd, outside the workspace); it must hold its own `.git`, checked here
 * and never by git, which would climb to a repo above the parent. Reads the disk, runs nothing.
 * @param {Workspace} ws @param {WorkspaceRepo & { dir: string }} child @returns {string} */
export function childFolderProblem(ws, child) {
  if (!existsSync(child.dir)) return "that folder does not exist";
  const root = real(ws.root);
  const dir = real(child.dir);
  if (!dir.startsWith(root + path.sep))
    return `its real path ${dir} is outside the workspace ${root}`;
  if (!existsSync(path.join(child.dir, ".git")))
    return "it is not the top of a git work tree (no .git of its own)";
  return "";
}

/** The child repo `p` belongs to: the child folder it is in (`repoFor`), else the child whose
 * registered linked worktree holds it (`worktreeChild`: `issuekit worktree` makes one beside the
 * child, #198), else null. Runs git only when `p` is in no child folder.
 * @param {Workspace} ws @param {string} p @returns {(WorkspaceRepo & { dir: string }) | null} */
export function workspaceChild(ws, p) {
  return repoFor(ws, p) ?? worktreeChild(ws, p);
}

/** The child repo whose code `p` works on: the child `p` belongs to (`workspaceChild`), else
 * (`p` at the parent) the only child, else null. @param {Workspace} ws @param {string} p
 * @returns {(WorkspaceRepo & { dir: string }) | null} */
export function codeChild(ws, p) {
  return workspaceChild(ws, p) ?? onlyChild(ws);
}

/** The repos an issue key (`x#12`, ui/lib/issue-ref.js) can name (#265): each child of the
 * workspace manifest at or above `start`, by its name lower-cased (as `parseIssueRef` reads a key's
 * prefix), with its GitHub `owner/name` in the one order (`listRepoSlug`; null when no source names
 * one); [] outside a workspace. THROWS on a broken manifest (`findWorkspace`). @param {string} [start]
 * @returns {{ name: string, slug: string | null }[]} */
export function projectRepos(start = process.cwd()) {
  const ws = findWorkspace(start);
  return (ws?.repos ?? []).map((r) => ({ name: r.name.toLowerCase(), slug: listRepoSlug(r) }));
}

/** THE order in which a repo of the project is found (#279), used by every resolver
 * (`projectRepos`, github-context `childRepo`, issuekit `workspaceRepo`): the project's repo list
 * (the manifest `remote`, when it is a GitHub URL), else the repo's own `.issuekit.json` `repo`,
 * else its git remote. A later source is read only when the earlier ones named none.
 * @param {string} listRemote the manifest `remote` ("" = none)
 * @param {() => string | null | undefined} own @param {() => string | null | undefined} gitRemote
 * @returns {string | null} */
export function repoInOrder(listRemote, own, gitRemote) {
  const named = githubSlug(listRemote) ?? own(); // an empty `repo` names nothing
  if (named) return named;
  return gitRemote() ?? null;
}

/** The GitHub repo of child `r` in the one order (`repoInOrder`), reading its own `.issuekit.json`
 * (`ownIssuekitConfig`) and its `origin` (`gitRemoteSlug`). An own file that cannot be read names
 * nothing: the order goes on to the git remote, and the other repos are not stopped.
 * @param {WorkspaceRepo & { dir: string }} r @returns {string | null} */
export function listRepoSlug(r) {
  const own = () => {
    try {
      return ownIssuekitConfig(r.dir)?.cfg?.repo;
    } catch {
      return null;
    }
  };
  return repoInOrder(r.remote, own, () => gitRemoteSlug(r.dir));
}

/** What is said when no source of the one order names a GitHub repo for repo `name` (#279).
 * @param {string} name @returns {string} */
export const noRepoFound = (name) =>
  `no GitHub repo was found for repo ${name}: its entry in the repo list (.xenomoon/workspace.json) has no GitHub "remote", its folder has no .issuekit.json "repo", and its git remote "origin" is not a GitHub URL. Set one of them.`; // prettier-ignore

/** The `.issuekit.json` of the folder `dir` itself (a workspace child's own file), or null. THROWS,
 * naming the file, when it is not a JSON object.
 * @param {string} dir @returns {{ dir: string, cfg: { repo?: string } } | null} */
export function ownIssuekitConfig(dir) {
  const file = path.join(dir, ".issuekit.json");
  if (!existsSync(file)) return null;
  /** @type {unknown} */
  let cfg;
  try {
    cfg = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${file} is not valid JSON`, { cause: e });
  }
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg))
    throw new Error(`${file} must contain a JSON object`);
  return { dir, cfg: /** @type {{ repo?: string }} */ (cfg) };
}

/** `owner/name` of the GitHub `origin` of the repo whose top is `dir`, or null (no `.git` of its
 * own, so git never climbs to a repo above it; no origin; another host; a failed read).
 * @param {string} dir @returns {string | null} */
export function gitRemoteSlug(dir) {
  if (!existsSync(path.join(dir, ".git"))) return null;
  const r = runGit("git", ["remote", "get-url", "origin"], { cwd: dir, env: cwdGitEnv() });
  return r.status === 0 ? githubSlug(r.stdout) : null;
}

/** The variables that point git at a repo other than its `cwd`'s (git(1), ENVIRONMENT VARIABLES). */
const REPO_VARS = new Set([
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_PREFIX",
]);

/** The process env without the variables that point git at a repo (`REPO_VARS`), so a GIT_DIR or
 * GIT_INDEX_FILE set by a calling git hook cannot make git read another repo than its `cwd`'s; the
 * others (GIT_SSH_COMMAND, say) are kept. @returns {NodeJS.ProcessEnv} */
export const cwdGitEnv = () =>
  Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.has(k)));

/** `owner/name` from a GitHub remote URL (ssh or https), or null for any other host.
 * @param {string} remote @returns {string | null} */
export function githubSlug(remote) {
  const m = /github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(remote.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}
