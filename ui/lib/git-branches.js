// The project's branches read from git: its default branch and every branch name. Shared by the
// installer (ui/server/cli/new.js) and the task store, so neither depends on the other. A folder
// that is no readable repo reads as "unknown" (null, no branches); any other error is a bug and
// is thrown, never read as "not a repo".

import { execFileSync } from "node:child_process";
import { loadWorkspace } from "./workspace.js";

/** Branch names from `git for-each-ref --format=%(refname) refs/heads refs/remotes` output:
 * `refs/heads/<name>` and `refs/remotes/<remote>/<name>` give `<name>`; a remote's `HEAD`
 * symref is not a branch. Unique, in first-seen order.
 * @param {string} out @returns {string[]} */
export function branchNames(out) {
  /** @type {Set<string>} */
  const names = new Set();
  for (const line of out.split("\n")) {
    const ref = line.trim();
    const name = ref.startsWith("refs/heads/")
      ? ref.slice("refs/heads/".length)
      : ref.startsWith("refs/remotes/")
        ? ref.split("/").slice(3).join("/")
        : "";
    if (name && name !== "HEAD") names.add(name);
  }
  return [...names];
}

/** stdout of `git -C dir ...args`, or null when the git call itself failed (non-zero exit or
 * spawn error). execFileSync's error then carries the spawnSync result (`status`, null on a
 * spawn error) — nodejs.org/api/child_process.html#child_processexecfilesyncfile-args-options;
 * an error without it (a TypeError from a bad argument) is rethrown.
 * @param {string} dir @param {string[]} args @returns {string | null} */
function gitRead(dir, args) {
  try {
    return execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch (e) {
    if (e instanceof Error && "status" in e) return null;
    throw e;
  }
}

/** How to record a repo's default branch when it cannot be read: `git remote set-head origin
 * --auto` queries the remote's HEAD and sets refs/remotes/origin/HEAD to it (git-remote(1),
 * git 2.51: set-head, "With -a or --auto"). */
export const SET_HEAD_FIX = "run `git remote set-head origin --auto` in it to record it";

/** The project's own default branch — what "lands on main" actually means here: the target of
 * `origin/HEAD`; else the one of `main` / `master` that exists (local or remote-tracking) when
 * exactly one does. Never the checked-out branch: a feature branch is no default. Null when
 * unknown or `dir` is not a readable repo (the caller decides, and says so).
 * @param {string} dir @returns {string | null} */
export function projectDefaultBranch(dir) {
  // null: not a repo, or no origin/HEAD
  const head = gitRead(dir, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])?.trim();
  if (head) return head.replace(/^origin\//, "");
  const known = projectBranches(dir).filter((b) => b === "main" || b === "master");
  return known.length === 1 ? (known[0] ?? null) : null;
}

/** Every local and remote-tracking branch name of `dir` (branchNames); empty when `dir` is not
 * a readable repo. `git for-each-ref` prints one `%(refname)` per ref matching a pattern, "the
 * part after $GIT_DIR/" (git-for-each-ref(1), git 2.51: <pattern>, refname).
 * @param {string} dir @returns {string[]} */
export function projectBranches(dir) {
  const out = gitRead(dir, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes"]);
  return out === null ? [] : branchNames(out);
}

/** The one default branch of a multi-repo workspace parent's children (ui/lib/workspace.js) —
 * the parent itself is not a repo. Pure: the caller reads each child's default branch (null =
 * unreadable). `branch` is set only when every child is readable and all agree; otherwise
 * `warnings` say why and `guess` is what the installer assumes ("main" when a child has it or
 * none is readable, else the first child's branch).
 * @param {{ name: string, branch: string | null }[]} children
 * @returns {{ branch: string | null, guess: string, warnings: string[] }} */
export function childDefaultBranch(children) {
  /** @type {string[]} */
  const warnings = [];
  /** @type {Set<string>} */
  const branches = new Set();
  for (const c of children) {
    if (c.branch) branches.add(c.branch);
    else
      warnings.push(
        `${c.name}: not a readable git repo, or no origin/HEAD and not exactly one of main / master — its default branch and deploys are unknown (${SET_HEAD_FIX})`,
      );
  }
  const all = [...branches];
  if (all.length === 0) warnings.push("no child repo was readable");
  if (all.length > 1)
    warnings.push(
      `children disagree on the default branch (${children
        .filter((c) => c.branch)
        .map((c) => `${c.name}=${c.branch}`)
        .join(", ")})`,
    );
  const guess = all.length === 1 || !branches.has("main") ? (all[0] ?? "main") : "main";
  return { branch: warnings.length === 0 ? guess : null, guess, warnings };
}

/** The project's default branch and every branch name; a multi-repo workspace parent reads its
 * child repos (childDefaultBranch) and lists the branches of all of them. `branch` null = unknown,
 * and `why` says why; `guess` is what the installer assumes then ("main" for a lone folder whose
 * default is unknown, childDefaultBranch's guess for a workspace). `workspace` is null for a lone repo,
 * else its manifest file, children and warnings. A broken workspace manifest throws.
 * @param {string} dir
 * @returns {{ branch: string | null, guess: string, branches: string[], why: string,
 *   workspace: { file: string, repos: { name: string, dir: string, branch: string | null }[],
 *     warnings: string[] } | null }} */
export function projectBranchFacts(dir) {
  const ws = loadWorkspace(dir);
  if (!ws) {
    const branch = projectDefaultBranch(dir);
    const branches = projectBranches(dir);
    const repo = gitRead(dir, ["rev-parse", "--git-dir"]) !== null;
    const why = branch
      ? ""
      : repo
        ? `${dir} has no origin/HEAD and not exactly one of main / master, so its default branch is unknown; ${SET_HEAD_FIX}`
        : `${dir} is not a readable git repo, so its default branch is unknown`;
    return {
      branch,
      guess: branch ?? "main",
      branches,
      why,
      workspace: null,
    };
  }
  const repos = ws.repos.map((r) => ({
    name: r.name,
    dir: r.dir,
    branch: projectDefaultBranch(r.dir),
  }));
  const { branch, guess, warnings } = childDefaultBranch(repos);
  return {
    branch,
    guess,
    branches: [...new Set(repos.flatMap((r) => projectBranches(r.dir)))],
    why: branch ? "" : `the workspace's repos give no one default branch: ${warnings.join("; ")}`,
    workspace: { file: ws.file, repos, warnings },
  };
}
