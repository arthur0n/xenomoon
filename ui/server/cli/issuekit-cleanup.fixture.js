// Shared helpers of the issuekit cleanup tests (#103): a git runner, the repo builders, the CLI
// runner and the section-mark reader. The fake `gh` fails at once, so nothing reaches GitHub.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const CLI = fileURLToPath(new URL("./issuekit.js", import.meta.url));

/** @param {string} cwd @param {string[]} args */
export const git = (cwd, args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

/** @type {string[]} */ const roots = [];
/** Remove every temp repo the builders made; each test file calls it from `after`. */
export const cleanRoots = () => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
};

/** A repo with a bare origin, `main` pushed and a failing `gh` on PATH.
 * @returns {{ root: string, repo: string, env: NodeJS.ProcessEnv }} */
export function baseRepo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ik-cleanup-")));
  roots.push(root);
  const repo = join(root, "repo");
  git(root, ["init", "-q", "--bare", "remote.git"]);
  git(root, ["init", "-q", "-b", "main", "repo"]);
  git(repo, ["config", "user.email", "t@example.invalid"]);
  git(repo, ["config", "user.name", "t"]);
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  writeFileSync(join(repo, "a.txt"), "a\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-qm", "init"]);
  git(repo, ["remote", "add", "origin", join(root, "remote.git")]);
  git(repo, ["push", "-q", "-u", "origin", "main"]);
  return { root, repo, env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}` } };
}

/** @param {string} dir @param {string} file @param {string} msg */
export function commitFile(dir, file, msg) {
  writeFileSync(join(dir, file), `${file}\n`);
  git(dir, ["add", "."]);
  git(dir, ["commit", "-qm", msg]);
}

/** Branch `name` with one commit of its own (`name.txt`), in a worktree at root/name or not.
 * @param {string} root @param {string} repo @param {string} name @param {boolean} inTree */
export function ownWork(root, repo, name, inTree) {
  const dir = inTree ? join(root, name) : repo;
  if (inTree) git(repo, ["worktree", "add", "-q", "-b", name, dir, "main"]);
  else git(repo, ["switch", "-qc", name, "main"]);
  commitFile(dir, `${name}.txt`, name);
  if (!inTree) git(repo, ["switch", "-q", "main"]);
}

/** Land those branches' files on main as a new commit (what a squash merge leaves).
 * @param {string} repo @param {string[]} names */
export function land(repo, names) {
  for (const n of names) writeFileSync(join(repo, `${n}.txt`), `${n}.txt\n`);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-qm", "squash"]);
  git(repo, ["push", "-q", "origin", "main"]);
}

/** @param {string} cwd @param {NodeJS.ProcessEnv} env @param {string[]} extra */
export const cleanupIn = (cwd, env, extra) =>
  spawnSync(process.execPath, [CLI, "cleanup", "--base", "main", ...extra], {
    cwd,
    env,
    encoding: "utf8",
  });

/** The row of one section: its mark for the entry whose name is (or ends with) `name`.
 * @param {string} out @param {string} section header prefix @param {string} name
 * @returns {string | undefined} */
export function mark(out, section, name) {
  const lines = out.split("\n");
  const at = lines.findIndex((l) => l.startsWith(section));
  assert.ok(at >= 0, `no section ${section}`);
  for (const l of lines.slice(at + 1)) {
    if (!l.startsWith("  ")) break;
    const [m = "", n = ""] = l.trim().split(/\s{2,}/);
    if (n === name || n.endsWith(`/${name}`)) return m;
  }
  return undefined;
}
export const WT = "worktrees:";
export const LOCAL = "local branches:";
export const REMOTE = "remote branches on origin";

/** @param {string} repo @param {string} root */
export const snapshot = (repo, root) => ({
  branches: git(repo, ["branch", "--format", "%(refname)"]),
  trees: git(repo, ["worktree", "list", "--porcelain"]),
  remote: git(repo, ["ls-remote", join(root, "remote.git")]),
});

/** @param {string} repo */
export const localBranches = (repo) =>
  git(repo, ["branch", "--format", "%(refname:short)"]).split("\n");

/** A repo on `main` with one commit, no origin, and the failing `gh` on PATH. */
export function plainRepo() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ik-cleanup-")));
  roots.push(root);
  const repo = join(root, "repo");
  git(root, ["init", "-q", "-b", "main", "repo"]);
  git(repo, ["config", "user.email", "t@example.invalid"]);
  git(repo, ["config", "user.name", "t"]);
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  commitFile(repo, "a.txt", "init");
  return { root, repo, env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}` } };
}
