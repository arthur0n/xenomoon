// The real-git fixture of the `issuekit worktree` tests: a bare origin, a pusher and the clone
// under test, with a `gh` stub on PATH; the verb is spawned (it reads process.cwd()).
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, unlinkSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "issuekit.js");

/** @param {string} cwd @param {string[]} args @returns {string} */
export const git = (cwd, args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();

/** @param {string} dir @param {string} file @param {string} msg */
export const commitFile = (dir, file, msg) => {
  writeFileSync(path.join(dir, file), `${msg}\n`);
  git(dir, ["add", file]);
  git(dir, ["commit", "-q", "-m", msg]);
};

/** One bare origin + a pusher ("other") + the clone ("proj", the main checkout under test) with
 * a gh stub and a `.xenomoon/settings.json` (git-excluded, so it never reads as dirty).
 * @param {string} prefix */
export function makeRepo(prefix) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  const origin = path.join(root, "origin.git");
  const other = path.join(root, "other");
  const clone = path.join(root, "proj");
  const bin = path.join(root, "bin");
  git(root, ["init", "-q", "--bare", "-b", "main", origin]);
  git(root, ["clone", "-q", origin, other]);
  git(other, ["checkout", "-q", "-b", "main"]);
  commitFile(other, "a.txt", "one");
  git(other, ["push", "-q", "origin", "main"]);
  git(root, ["clone", "-q", origin, clone]);
  mkdirSync(bin);
  writeFileSync(path.join(bin, "gh"), `#!/bin/sh\necho '{"title":"Some title!"}'\n`);
  chmodSync(path.join(bin, "gh"), 0o755);
  mkdirSync(path.join(clone, ".xenomoon"));
  writeFileSync(path.join(clone, ".git", "info", "exclude"), ".xenomoon\n", { flag: "a" });
  /** @param {object | null} block */
  const setWays = (block) => {
    const file = path.join(clone, ".xenomoon", "settings.json");
    if (block === null) {
      if (existsSync(file)) unlinkSync(file);
    } else writeFileSync(file, JSON.stringify({ waysOfWorking: block }));
  };
  /** @param {string} cwd @param {string[]} args */
  const verb = (cwd, args) => {
    const r = spawnSync("node", [CLI, "worktree", ...args, "--repo", "o/r"], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    });
    return { status: r.status, out: r.stdout, err: r.stderr };
  };
  const worktrees = () => git(clone, ["worktree", "list", "--porcelain"]).split("\n").filter((l) => l.startsWith("worktree ")); // prettier-ignore
  /** Origin commits the clone does not have yet (its local main stays behind). @param {string} file @param {string} msg */
  const originAdvances = (file, msg) => {
    commitFile(other, file, msg);
    git(other, ["push", "-q", "origin", "main"]);
  };
  return { root, origin, other, clone, setWays, verb, worktrees, originAdvances };
}
