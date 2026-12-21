// Test support: a temp git repo with empty commits, made fast (one fast-import call per batch). Its
// git calls read no machine config (no signing, no user identity of the machine).
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const ID = ["-c", "user.name=test", "-c", "user.email=test@example.invalid"];

/** A temp git repo on branch main. `git` runs one git call in it (trimmed output); `commits` adds
 * one empty commit per title on main and gives the new HEAD; `remove` deletes the folder.
 * @param {string} prefix the temp folder's name prefix */
export function tempGitRepo(prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  /** @param {string[]} args @param {string} [input] @returns {string} */
  const git = (args, input) =>
    execFileSync("git", ["-C", dir, ...ID, "-c", "commit.gpgsign=false", ...args], {
      encoding: "utf8",
      env: ENV,
      input,
      stdio: ["pipe", "pipe", "ignore"],
    }).trim();
  git(["init", "-q", "-b", "main"]);
  let time = 1_700_000_000;
  /** @param {string[]} titles @returns {string} the new HEAD */
  const commits = (titles) => {
    let parent = "";
    try {
      parent = git(["rev-parse", "-q", "--verify", "HEAD"]);
    } catch {
      // an empty repo: the first commit has no parent
    }
    const stream = titles
      .map((title, i) =>
        [
          "commit refs/heads/main",
          `committer test <test@example.invalid> ${(time += 1)} +0000`,
          `data ${Buffer.byteLength(title)}`,
          title,
          ...(i === 0 && parent ? [`from ${parent}`] : []),
          "",
        ].join("\n"),
      )
      .join("");
    git(["fast-import", "--quiet"], stream);
    return git(["rev-parse", "HEAD"]);
  };
  const remove = () => {
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, git, commits, remove };
}
