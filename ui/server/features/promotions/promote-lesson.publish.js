// Publish one prepared lesson (#147) as a pull request on the framework repo, from a temporary git
// worktree at a freshly fetched main: the framework checkout's branch, index and files are never
// touched. Every git and gh child runs with the framework owner's env; the checks a commit hook
// would run are run here in code, and a check that cannot run refuses.
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { frameworkHttpsUrl } from "../../../lib/framework-remote.js";
import { run } from "../../cli/issuekit-lib.js";
import { NAME_CHECK, nameRefusal } from "../../cli/issuekit-framework.js";
import { contaminationHits, gateTerms } from "../../cli/gen-contamination.js";
import { frameworkOwnerEnv, urlRewriteRefusal } from "../../core/gh-token.js";
import { outputOf, pushAndOpenPr } from "../../core/framework-publish.js";
import { domainPluginDirOf } from "../../core/plugin-dirs.js";
import { reindex } from "../library/record-ops.js";
import { KEBAB } from "../library/record-ops.text.js";
import { safeWrite } from "../library/safe-path.js";
import { PACK_TAKEN, termHits } from "./promote-lesson.js";

/** @typedef {import("./promote-lesson.js").Lesson} Lesson */
/** @typedef {import("./promote-lesson.js").ProjectTerms} ProjectTerms */
/** @typedef {import("../../core/framework-publish.js").Exec} Exec */
/** @typedef {Record<string, string | undefined>} Env */
/** @typedef {{ ok: true, url: string, branch: string, existing: boolean } | { ok: false, refusal: string }} Published */
/**
 * @typedef {object} PublishDeps
 * @property {Exec} [exec] runs every git and gh child
 * @property {(dir: string) => { url: string, repo: string } | { error: string }} [httpsUrl]
 * @property {(repo: string) => { env: Env } | { refusal: string }} [ownerEnv]
 * @property {(dir: string, text: string) => string | null} [nameCheck] the name check of a text
 * @property {string} [tmp] the folder the temporary worktree is made in (default: the OS temp folder)
 */

/** The line every lesson pull request's body ends with. */
export const LESSON_LINE = "This is a lesson promoted from a project's library.";

/** A refusal thrown out of a step; publishLesson returns it as `{ ok: false, refusal }`. */
class Refused extends Error {}

/** @param {string} refusal @returns {never} */
const refuse = (refusal) => {
  throw new Refused(refusal);
};

/**
 * One git step in `cwd` with the owner's env; a failure refuses with git's output.
 * @param {{ exec: Exec, env: Env }} ctx @param {string} cwd @param {string[]} args @param {string} what
 */
function git({ exec, env }, cwd, args, what) {
  const r = exec("git", args, { cwd, env, allowFail: true });
  if (r.status !== 0)
    refuse(`${what} failed (git ${args[0]}); nothing was published:\n${outputOf(r)}`);
  return r;
}

/** The folder prefix of this function's temporary worktrees, inside the temp folder. */
const WT_PREFIX = "xm-lesson-wt-";

/** Is `at` a worktree this function made, `<tmp>/xm-lesson-wt-XXXXXX/wt` (mkdtemp adds 6 chars)?
 * @param {string} tmpReal the temp folder's real path @param {string} at */
const isOwnWorktree = (tmpReal, at) =>
  path.basename(at) === "wt" &&
  path.dirname(path.dirname(at)) === tmpReal &&
  /^xm-lesson-wt-[A-Za-z0-9]{6}$/.test(path.basename(path.dirname(at)));

/** Remove what a crashed earlier run left for exactly `branch`: its own temporary worktree, then
 * the local branch. A worktree elsewhere on that branch, or the branch with no own worktree, was
 * not made here: refused, never removed.
 * @param {{ exec: Exec, env: Env }} ctx @param {string} dir @param {string} branch @param {string} tmpReal */
function clearLeftover(ctx, dir, branch, tmpReal) {
  const opts = { cwd: dir, env: ctx.env, allowFail: true };
  const list = git(ctx, dir, ["worktree", "list", "--porcelain"], "listing the worktrees");
  let own = false;
  for (const block of list.out.split("\n\n")) {
    const at = /^worktree (.+)$/m.exec(block)?.[1];
    if (!at || !block.split("\n").includes(`branch refs/heads/${branch}`)) continue;
    if (!isOwnWorktree(tmpReal, at))
      refuse(`the branch ${branch} is checked out in ${at}, a worktree this promotion did not make: remove that worktree by hand, then promote again; nothing was published`); // prettier-ignore
    ctx.exec("git", ["worktree", "remove", "--force", at], opts);
    own = true;
  }
  ctx.exec("git", ["worktree", "prune"], opts);
  const ref = ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`];
  if (ctx.exec("git", ref, opts).status !== 0) return;
  if (!own)
    refuse(`a local branch ${branch} exists that this promotion did not make: delete it by hand (git branch -D ${branch}) or rename the lesson, then promote again; nothing was published`); // prettier-ignore
  ctx.exec("git", ["branch", "-D", branch], opts);
}

/** Remove this run's worktree `wt`, then `branch` only when `wt` had it checked out (made here).
 * @param {{ exec: Exec, env: Env }} ctx @param {string} dir @param {string} wt @param {string} branch */
function removeOwn(ctx, dir, wt, branch) {
  const opts = { cwd: dir, env: ctx.env, allowFail: true };
  const head = existsSync(wt)
    ? ctx.exec("git", ["symbolic-ref", "--quiet", "HEAD"], { ...opts, cwd: wt }).out.trim()
    : "";
  ctx.exec("git", ["worktree", "remove", "--force", wt], opts);
  ctx.exec("git", ["worktree", "prune"], opts);
  if (head === `refs/heads/${branch}`) ctx.exec("git", ["branch", "-D", branch], opts);
}

/** Does `branch` exist at `url`? `git ls-remote --exit-code` exits 2 when no ref matches.
 * @param {{ exec: Exec, env: Env }} ctx @param {string} dir @param {string} url @param {string} branch */
function remoteHas(ctx, dir, url, branch) {
  const args = ["ls-remote", "--exit-code", "--heads", url, `refs/heads/${branch}`];
  const r = ctx.exec("git", args, { cwd: dir, env: ctx.env, allowFail: true });
  if (r.status === 2) return false;
  if (r.status !== 0)
    refuse(`the branches of ${url} could not be read; nothing was published:\n${outputOf(r)}`);
  return true;
}

/** The refusal of the outgoing checks on the staged worktree, or null.
 * @param {{ exec: Exec, env: Env, project: ProjectTerms }} ctx @param {string} frameworkDir
 * @param {string} wt @param {string} library @param {string[]} paths the two staged files */
function worktreeChecks(ctx, frameworkDir, wt, library, paths) {
  for (const rel of paths) {
    const named = termHits(`${rel}\n${readOr(path.join(wt, rel)) ?? ""}`, ctx.project);
    if (named) return `${rel} names the project (${named}); nothing was published`;
  }
  const names = ctx.exec(process.execPath, [NAME_CHECK, "--staged", "--repo", wt], {
    cwd: wt,
    env: ctx.env,
    allowFail: true,
  });
  if (names.status !== 0)
    return `the name check refused the lesson, or could not run; nothing was published:\n${outputOf(names) || `exit ${String(names.status)}`}`;
  let hits;
  try {
    hits = contaminationHits([[library, true]], gateTerms(frameworkDir));
  } catch (e) {
    return `the contamination check could not run (${e instanceof Error ? e.message : String(e)}); nothing was published`;
  }
  if (!hits.length) return null;
  const each = hits.map((h) => `${path.relative(wt, h.file)} — ${h.signal} ("${h.match}")`);
  return `the contamination check refused the lesson; nothing was published:\n${each.join("\n")}`;
}

/**
 * Write the record and its index in the worktree, check, and commit exactly those two files.
 * @param {{ exec: Exec, env: Env, project: ProjectTerms }} ctx @param {string} frameworkDir @param {string} wt
 * @param {string} library @param {Lesson} lesson @param {string} message
 */
function commitLesson(ctx, frameworkDir, wt, library, lesson, message) {
  const file = path.join(library, lesson.relPath);
  if (existsSync(file)) refuse(`\`${lesson.relPath}\`: ${PACK_TAKEN} Nothing was published.`);
  safeWrite(library, file, lesson.text);
  reindex(library, lesson.kind);
  const paths = [file, path.join(library, lesson.kind, "index.md")].map((f) =>
    path.relative(wt, f),
  );
  git(ctx, wt, ["add", "--", ...paths], "staging the lesson");
  const refused = worktreeChecks(ctx, frameworkDir, wt, library, paths);
  if (refused) refuse(refused);
  git(ctx, wt, ["commit", "--quiet", "-m", message, "--", ...paths], "committing the lesson");
}

/**
 * Make the worktree `wt` at the fetched tip of `branch` at `url` when it exists there, else at the
 * fetched `main`, on a new local `branch`. Returns whether the branch existed at `url`.
 * @param {{ exec: Exec, env: Env }} ctx
 * @param {{ frameworkDir: string, wt: string, url: string, branch: string }} at @returns {boolean}
 */
function checkoutAt(ctx, { frameworkDir, wt, url, branch }) {
  const existing = remoteHas(ctx, frameworkDir, url, branch);
  const add = ["worktree", "add", "--quiet", "--no-checkout", "--detach", wt];
  git(ctx, frameworkDir, add, "making the worktree");
  assertNoRewrite(ctx, wt, url);
  const ref = existing ? `refs/heads/${branch}` : "refs/heads/main";
  git(ctx, wt, ["fetch", "--quiet", "--no-tags", url, ref], "fetching");
  git(ctx, wt, ["reset", "--quiet", "--hard", "FETCH_HEAD"], "checking out the fetched commit");
  git(ctx, wt, ["switch", "--quiet", "-c", branch], "making the branch");
  return existing;
}

/** Refuse when git, run in `cwd`, would rewrite `url` (#147): conditional includes (gitdir,
 * onbranch) make the worktree's effective config differ from the framework folder's, so this runs
 * in the folder of each network step. @param {{ exec: Exec, env: Env }} ctx @param {string} cwd @param {string} url */
function assertNoRewrite({ exec, env }, cwd, url) {
  const rewritten = urlRewriteRefusal({ url, dir: cwd, env, exec });
  if (rewritten) refuse(rewritten);
}

/** The file's text, or null when it cannot be read. @param {string} file */
function readOr(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** @param {unknown} e @returns {Published} */
function asRefusal(e) {
  if (e instanceof Refused) return { ok: false, refusal: e.message };
  throw e;
}

/** The refusal of the lesson's own words before any git child: the framework's name check, then
 * the selected project's names and business-rule lines in each of them, else null.
 * @param {(dir: string, text: string) => string | null} nameCheck @param {string} frameworkDir
 * @param {ProjectTerms} project @param {string[]} words */
function wordsRefusal(nameCheck, frameworkDir, project, words) {
  const named = nameCheck(frameworkDir, `${words.join("\n")}\n`);
  if (named) return `${named}\nnothing was published`;
  const hits = termHits(words.join("\n"), project);
  return hits ? `the lesson's name, branch or text names the project (${hits}); nothing was published` : null; // prettier-ignore
}

/** The HTTPS address, the owner's env, and the check that git will not rewrite that address
 * (before any network step), or the refusal.
 * @param {string} frameworkDir
 * @param {{ exec: Exec, httpsUrl: NonNullable<PublishDeps["httpsUrl"]>, ownerEnv: NonNullable<PublishDeps["ownerEnv"]> }} deps
 * @returns {{ target: { url: string, repo: string }, owner: { env: Env } } | { refusal: string }} */
function resolveTarget(frameworkDir, { exec, httpsUrl, ownerEnv }) {
  const target = httpsUrl(frameworkDir);
  if ("error" in target) return { refusal: target.error };
  const owner = ownerEnv(target.repo);
  if ("refusal" in owner) return owner;
  const rewritten = urlRewriteRefusal({ url: target.url, dir: frameworkDir, env: owner.env, exec });
  return rewritten ? { refusal: rewritten } : { target, owner };
}

/**
 * Publish `lesson` into the pack of `domain` as a pull request on the framework repo (no label).
 * Repeatable: a remote branch whose record equals `lesson.text` is not committed to again, only
 * its pull request is ensured (`existing: true` when one was open). `project` holds the selected
 * project's own terms; none of them may reach the slug, branch, message, title, body or files.
 * This run's worktree and local branch are removed on every exit.
 * @param {{ frameworkDir: string, domain: string, lesson: Lesson, project: ProjectTerms }} args
 * @param {PublishDeps} [deps] @returns {Published}
 */
export function publishLesson({ frameworkDir, domain, lesson, project }, deps = {}) {
  const { exec = run, httpsUrl = frameworkHttpsUrl, ownerEnv = frameworkOwnerEnv } = deps;
  const { nameCheck = (dir, text) => nameRefusal(dir, text, { exec }), tmp = tmpdir() } = deps;
  if (!KEBAB.test(domain)) return { ok: false, refusal: `"${domain}" is not a domain name` };
  const branch = `lesson/${domain}-${lesson.kind}-${lesson.slug}`;
  const message = `feat(${domain}): lesson ${lesson.kind}/${lesson.slug}`;
  const title = `lesson(${domain}): ${lesson.title}`;
  const body = `${lesson.description}\n\n${LESSON_LINE}`;
  const words = [lesson.slug, lesson.relPath, branch, message, title, body];
  const named = wordsRefusal(nameCheck, frameworkDir, project, words);
  if (named) return { ok: false, refusal: named };
  const resolved = resolveTarget(frameworkDir, { exec, httpsUrl, ownerEnv });
  if ("refusal" in resolved) return { ok: false, refusal: resolved.refusal };
  const { target, owner } = resolved;
  const ctx = { exec, env: owner.env, project };
  const tmpReal = realpathSync(tmp);
  const wt = path.join(mkdtempSync(path.join(tmpReal, WT_PREFIX)), "wt");
  try {
    clearLeftover(ctx, frameworkDir, branch, tmpReal);
    const existing = checkoutAt(ctx, { frameworkDir, wt, url: target.url, branch });
    const library = path.join(domainPluginDirOf(wt, domain), "library");
    if (existing) {
      if (readOr(path.join(library, lesson.relPath)) !== lesson.text)
        refuse(
          `the branch ${branch} at ${target.url} already holds a different ${lesson.relPath}: delete that branch, or rename the lesson, then promote it again`,
        );
    } else commitLesson(ctx, frameworkDir, wt, library, lesson, message);
    assertNoRewrite(ctx, wt, target.url); // on the lesson branch now: onbranch includes apply
    const request = { dir: wt, destination: target.url, repo: target.repo, branch, title, body };
    const published = pushAndOpenPr({ ...request, env: owner.env }, { exec });
    if (!published.ok) return published;
    return { ok: true, url: published.url, branch, existing: published.existing };
  } catch (e) {
    return asRefusal(e);
  } finally {
    removeOwn(ctx, frameworkDir, wt, branch);
    rmSync(path.dirname(wt), { recursive: true, force: true });
  }
}
