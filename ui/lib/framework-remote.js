// The framework checkout's publishing remote and its `owner/name`, and whether a command merges on
// it. Lives in ui/lib so the session hooks (plugin/hooks/*.mjs, which import only ui/lib), the
// web UI gate and the server CLIs share one definition.
import { spawnSync } from "node:child_process";
import { readCommand } from "./consequential.read.js";
import { readShell } from "./shell-read.js";
import { realPathOr } from "./project-paths.js";
import { childFolderProblem, findWorkspace } from "./workspace.js";

/** @typedef {(dir: string, args: string[]) => { status: number | null, stdout: string }} GitRunner */

/** @type {GitRunner} */
export const runGit = (dir, args) => {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  return { status: r.status, stdout: r.stdout ?? "" };
};

/** `owner/name` from an https, ssh:// or scp-style (`git@host:owner/name.git`) remote URL.
 * @param {string} url @returns {string | null} */
export function repoFromUrl(url) {
  const m = /^(?:[a-z+]+:\/\/[^/]+\/|[^@/:\s]+@[^:/\s]+:)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(
    url.trim(),
  );
  return m ? `${m[1]}/${m[2]}` : null;
}

/** The non-empty output lines of a git call, or none when it failed.
 * @param {{ status: number | null, stdout: string }} r @returns {string[]} */
const linesOf = (r) =>
  r.status === 0
    ? r.stdout
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

/**
 * The one publishing remote of the checkout at `dir`: `xenomoon` when present, else `origin`, and
 * the `owner/name` its push goes to (`git remote get-url --push --all`, which applies `pushurl`
 * and `pushInsteadOf`). `{ error }` when there is no such remote, a fetch or push URL contains
 * `xenodot-forge`, there is not exactly one push URL, a URL has no `owner/name` (a local path),
 * or the push goes to another repo than the fetch.
 * @param {string} dir @param {{ run?: GitRunner }} [deps]
 * @returns {{ remote: string, repo: string } | { error: string }}
 */
export function frameworkRemote(dir, { run = runGit } = {}) {
  const names = linesOf(run(dir, ["remote"]));
  const remote = ["xenomoon", "origin"].find((n) => names.includes(n));
  if (!remote) return { error: "this checkout has neither a 'xenomoon' nor an 'origin' remote" };
  const [url = ""] = linesOf(run(dir, ["remote", "get-url", remote]));
  const pushUrls = linesOf(run(dir, ["remote", "get-url", "--push", "--all", remote]));
  if ([url, ...pushUrls].some((u) => u.includes("xenodot-forge"))) {
    return {
      error: `remote '${remote}' points at a xenodot-forge repo, which is never published to`,
    };
  }
  if (pushUrls.length !== 1) {
    return {
      error: `remote '${remote}' has ${pushUrls.length} push URLs; publishing needs exactly one`,
    };
  }
  const fetched = repoFromUrl(url);
  if (!fetched) return { error: `remote '${remote}' has no owner/name URL` };
  const pushUrl = pushUrls[0] ?? "";
  const repo = repoFromUrl(pushUrl);
  if (!repo) return { error: `remote '${remote}' pushes to ${pushUrl}, which has no owner/name` };
  if (repo.toLowerCase() !== fetched.toLowerCase()) {
    return {
      error: `remote '${remote}' fetches from ${fetched} but pushes to ${repo}; make them the same repo before publishing`,
    };
  }
  return { remote, repo };
}

/** The HTTPS address `https://github.com/<owner>/<name>.git` of the framework repo, whatever form
 * its remote URL has (SSH or HTTPS); `{ error }` as `frameworkRemote` gives it (a xenodot-forge
 * repo stays refused). @param {string} dir @param {{ run?: GitRunner }} [deps]
 * @returns {{ url: string, repo: string } | { error: string }} */
export function frameworkHttpsUrl(dir, deps = {}) {
  const got = frameworkRemote(dir, deps);
  return "error" in got ? got : { url: `https://github.com/${got.repo}.git`, repo: got.repo };
}

/** The framework's `owner/name`, or null when `frameworkRemote` gives `{ error }` or throws.
 * @param {string} dir @returns {string | null} */
export function frameworkRepo(dir) {
  try {
    const got = frameworkRemote(dir);
    return "repo" in got && typeof got.repo === "string" ? got.repo : null;
  } catch {
    return null;
  }
}

/** @param {string} p @returns {string} the real path, or `p` when it cannot be resolved */
const real = (p) => realPathOr(p, (x) => x);

/** The cheap pre-test for a framework merge, on the words the reader unquoted (never the raw
 * text, so `gh pr mer"ge"` counts): merge words, and the two GraphQL merge mutations (no word
 * boundary there). Only decides whether the framework repo is worth reading. */
const MERGE_WORDS_RE = /\b(merge|merges|promote)\b|mergePullRequest|enablePullRequestAutoMerge/i;

/** The git common dir of the checkout at `dir` (real path), or null when it is none.
 * @param {string} dir @param {GitRunner} run @returns {string | null} */
function commonDir(dir, run) {
  const [out] = linesOf(run(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  return out ? real(out) : null;
}

/** The child repo folders of the workspace `projectDir` is in (its root or one of its children);
 * none outside a workspace or on an invalid manifest. A child with a `childFolderProblem` (missing,
 * a link out of the workspace, no `.git` of its own) is skipped. @param {string} projectDir @returns {string[]} */
function workspaceChildren(projectDir) {
  try {
    const ws = findWorkspace(projectDir);
    return ws ? ws.repos.filter((r) => !childFolderProblem(ws, r)).map((r) => r.dir) : [];
  } catch {
    return [];
  }
}

/** Is a folder a checkout of the project at `projectDir` (its own or a worktree: the same git
 * common dir)? The cd push shape's test (#158, `pushRefOf`). Reads git only when asked.
 * @param {string} projectDir @param {GitRunner} [run] @returns {(dir: string) => boolean} */
export function checkoutOf(projectDir, run = runGit) {
  return (dir) => {
    const mine = projectDir ? commonDir(projectDir, run) : null;
    return mine !== null && commonDir(dir, run) === mine;
  };
}

/** `checkoutOf`, and in a workspace every child repo of it (and their worktrees) too, so a
 * workspace root with no git of its own is resolved through its children (#179, the package gate).
 * @param {string} projectDir @param {GitRunner} [run] @returns {(dir: string) => boolean} */
export function projectCheckoutOf(projectDir, run = runGit) {
  const tests = [projectDir, ...(projectDir ? workspaceChildren(projectDir) : [])].map((d) =>
    checkoutOf(d, run),
  );
  return (dir) => tests.some((t) => t(dir));
}

/**
 * Every fact a gate decides from (`readCommand`), for `cmd` run in the folder `cwd`. Gathers the
 * framework-merge context first (real folders, the framework's `owner/name`); the repo is read
 * only for a merge-shaped command, through `readRepo` (a caller may cache it). Without merge
 * words there is no framework context, so the framework-merge fact is false, as before.
 * `projectDir` (default `cwd`) is the project a `cd <dir> && git push …` must be a checkout of
 * (`checkoutOf`, #158); the How-far check at the push uses the same folder.
 * @param {string} cmd @param {unknown} cwd @param {string} frameworkDir
 * The folder `cwd` reaches `readCommand` on every path (#179). `read` is the reader (a test spies on it).
 * @param {{ readRepo?: (dir: string) => string | null, spendPatterns?: string[], projectDir?: string, read?: typeof readCommand }} [deps]
 * @returns {import("./consequential.read.js").CommandFacts}
 */
export function commandFactsAt(
  cmd,
  cwd,
  frameworkDir,
  { readRepo = frameworkRepo, spendPatterns = [], projectDir, read = readCommand } = {},
) {
  const r = readShell(cmd);
  const inProject = checkoutOf(projectDir ?? (typeof cwd === "string" ? cwd : ""));
  const words = [...r.segs, ...r.subst].flat().concat(r.comments).join(" ");
  const here = typeof cwd === "string" && cwd ? real(cwd) : "";
  if (!MERGE_WORDS_RE.test(words)) return read(cmd, { cwd: here, spendPatterns, inProject });
  const dir = real(frameworkDir);
  return read(cmd, {
    cwd: here,
    frameworkDir: dir,
    frameworkRepo: readRepo(dir),
    spendPatterns,
    inProject,
  });
}

/**
 * Does `cmd`, run in the folder `cwd`, merge on the framework repo? The `frameworkMerge` fact of
 * `commandFactsAt`.
 * @param {string} cmd @param {unknown} cwd @param {string} frameworkDir
 * @param {{ readRepo?: (dir: string) => string | null }} [deps]
 * @returns {boolean}
 */
export function mergesFrameworkAt(cmd, cwd, frameworkDir, { readRepo = frameworkRepo } = {}) {
  return commandFactsAt(cmd, cwd, frameworkDir, { readRepo }).frameworkMerge;
}
