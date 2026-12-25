// Shared helpers of the base repo tests (#236): real temporary git repos made by the test, never
// the network and never this repo. `alpha-app` is the code repo, `alpha-site` its base repo.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { withBaseMark } from "./base-repo.js";

/** A fixed identity and no user or system git config (no signing, no hooks of the machine). */
export const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "alpha-bot",
  GIT_AUTHOR_EMAIL: "dev@example.invalid",
  GIT_COMMITTER_NAME: "alpha-bot",
  GIT_COMMITTER_EMAIL: "dev@example.invalid",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
};

/** git in `cwd`; its trimmed output. THROWS on a failure. @param {string} cwd @param {string[]} args */
export function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

/** An empty commit `message` in `cwd`; its sha. @param {string} cwd @param {string} message */
export function commit(cwd, message) {
  git(cwd, ["commit", "-q", "--allow-empty", "-m", message]);
  return git(cwd, ["rev-parse", "HEAD"]);
}

/** A repo at `dir` (made, or a folder already there) on main with one commit, pushed to a bare
 * origin `<dir>.git` that main tracks. @param {string} dir */
export function repoWithOrigin(dir) {
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  commit(dir, "start");
  git(dir, ["init", "-q", "--bare", "-b", "main", `${dir}.git`]);
  git(dir, ["remote", "add", "origin", `${dir}.git`]);
  git(dir, ["push", "-q", "-u", "origin", "main"]);
  return dir;
}

/** Make `dir`'s origin read as the GitHub repo `slug` (`owner/name`) while git still reaches the
 * bare `<dir>.git` (`insteadOf`): promote checks that origin IS the repo it merges into.
 * @param {string} dir @param {string} slug */
export function originAs(dir, slug) {
  const url = `https://github.com/${slug}.git`;
  git(dir, ["config", `url.${dir}.git.insteadOf`, url]);
  git(dir, ["remote", "set-url", "origin", url]);
  return dir;
}

/** repoWithOrigin, then a `develop` branch with one commit per subject, pushed; HEAD on main.
 * With `slug`, origin reads as that GitHub repo (originAs).
 * @param {string} dir @param {string[]} subjects @param {string} [slug] */
export function promoteRepo(dir, subjects, slug) {
  repoWithOrigin(dir);
  if (slug) originAs(dir, slug);
  git(dir, ["switch", "-q", "-c", "develop"]);
  for (const s of subjects) commit(dir, s);
  git(dir, ["push", "-q", "-u", "origin", "develop"]);
  git(dir, ["switch", "-q", "main"]);
  return dir;
}

/** Take the base repo `site`'s main into the branch checked out in `app` as an update merge
 * (subject `subject`, the mark of its base commit, or of `mark` when given: a broken mark).
 * @param {string} app @param {string} site @param {string} subject @param {string} [mark] */
export function updateMerge(app, site, subject, mark) {
  git(app, ["fetch", "-q", site, "main"]);
  const base = git(app, ["rev-parse", "FETCH_HEAD"]);
  const message = withBaseMark(subject, mark ?? base);
  git(app, ["merge", "-q", "--no-ff", "--allow-unrelated-histories", "-m", message, base]);
  return { merge: git(app, ["rev-parse", "HEAD"]), base };
}
