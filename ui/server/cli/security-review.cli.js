// `issuekit security-review [branch]` (#255): reviews the commit of refs/heads/<branch> (default
// HEAD) with Claude Code's `/security-review` against its target (the open pull request's base,
// else the branch the way of working lands on), and saves the private file of that commit. A
// commit already reviewed against the same target branch, target commit and merge base is not
// reviewed again (#276). `--finding <id> --reason "<text>"` writes the
// reason of one finding of that commit's file; the tool cannot check who wrote it, it keeps the
// words. The output names counts, the worst severity and the private file, never a title, file
// or line of a finding.
import path from "node:path";
import { saveFile } from "../features/hub/mac-check.js";
import { prGateFacts } from "./issuekit-plumb.js";
import { branchDoctrine, enterCodeFolder, readOpenPr } from "./issuekit-push.js";
import { rangeBase } from "./issuekit-push.open-pr.js";
import { str, verbRepos } from "./issuekit-lib.js";
import { ownListRepoNames } from "../../lib/github-context.js";
import { commitOf, countText, exemptWhy, gitIn, openHighs, readRecord, recordPath, REVIEW_RULES, reviewCommand, SEVERITIES } from "./security-review.js"; // prettier-ignore
import { runReview } from "./security-review.run.js";
import { ASK_ABOVE, askLine, ownerYesRefusal, partLine } from "./security-review.ask.js";
import { spawnClaude } from "./security-review.spawn.js";
import { stopWithProcess } from "./security-review.clone.js";
import { takeReviewLock } from "./security-review.lock.js";

/** @typedef {import("./security-review.js").GitRun} GitRun */
/** @typedef {import("./security-review.js").ReviewRecord} ReviewRecord */
/** @typedef {import("./security-review.spawn.js").ClaudeRunner} ClaudeRunner */
/** What the command reads and starts; tests pass fakes. `target(branch, remote)`: the target
 * branch name.
 * @typedef {{ git: GitRun, runClaude: ClaudeRunner, env: Record<string, string | undefined>,
 *   now: () => Date, target: (branch: string, remote: string) => string, makeTemp?: () => string,
 *   tempRoot?: string, signal?: AbortSignal, ownerYes?: string, askAbove?: number, onPart?: (n: number, m: number) => void,
 *   lock?: import("./security-review.lock.js").LockDeps }} CliDeps */
/** @typedef {{ code: 0 | 1, lines: string[] }} CliOut */

/** The most characters of a reason the file keeps. */
const REASON_CAP = 1000;

/** The text of a finished record: counts, the worst open severity, the file; exit 1 on an open
 * high. @param {ReviewRecord} rec @param {string} file @param {string} branch @returns {CliOut} */
function report(rec, file, branch) {
  const short = rec.commit.slice(0, 7);
  const open = openHighs(rec);
  const worst = SEVERITIES.find((s) => rec.findings.some((f) => f.severity === s));
  const parts = rec.parts && rec.parts > 1 ? `reviewed in ${rec.parts} parts, ` : "";
  const head = `security review of ${short}: ${parts}${rec.noRun ? `${rec.noRun}, ` : ""}${countText(rec.findings)}${worst ? `, worst ${worst}` : ""}. Private file: ${file}`; // prettier-ignore
  if (!open.length) return { code: 0, lines: [head, "PASS — this commit may be pushed."] };
  const ids = open.map((f) => f.id).join(", ");
  const run = reviewCommand(branch);
  return { code: 1, lines: [head, `STOP — ${open.length} open high finding(s) (ids ${ids}). Fix them (a new commit gets a new review), or give each a reason: \`${run} --finding <id> --reason "<why>"\`. A false alarm: the pusher writes it, never the author; a real one goes out only with the owner's yes as the reason.`] }; // prettier-ignore
}

/** @param {string} why @param {string} branch @returns {CliOut} */
const unfinished = (why, branch) => ({ code: 1, lines: [`STOP — the security review did not finish: ${why}. No result was saved and nothing may be pushed: run \`${reviewCommand(branch)}\` again later.`] }); // prettier-ignore

/** The stop of a review with more than ASK_ABOVE parts to run (#345): nothing saved, no Claude,
 * the command with the owner's yes, and the fixed line the publish side reads (readAsk).
 * @param {number} parts @param {string} commit @param {string} branch @param {number} above the
 * limit in use @returns {CliOut} */
const askOut = (parts, commit, branch, above) => ({
  code: 1,
  lines: [
    `STOP — the security review of ${commit.slice(0, 7)} has ${parts} parts to run, more than ${above}: the owner is asked first. Claude was not started, nothing was saved and nothing may be pushed.`, // prettier-ignore
    `With the owner's yes (only the owner's counts, for this commit only): \`${reviewCommand(branch)} --owner-yes ${commit}\``, // prettier-ignore
    askLine(parts, commit),
  ],
});

/** Write `reason` on finding `id` of the commit's file. @param {string} file @param {ReviewRecord} rec
 * @param {string} id @param {string} reason @param {string} branch @returns {CliOut} */
function writeReason(file, rec, id, reason, branch) {
  const f = rec.findings.find((x) => String(x.id) === id);
  if (!f) return { code: 1, lines: [`STOP — the review of ${rec.commit.slice(0, 7)} has no finding ${id}.`] }; // prettier-ignore
  if (!reason.trim()) return { code: 1, lines: ["STOP — the reason is empty."] };
  f.reason = reason.trim().slice(0, REASON_CAP);
  if (!saveFile(path.dirname(file), path.basename(file), `${JSON.stringify(rec, null, 2)}\n`))
    return { code: 1, lines: [`STOP — ${file} could not be written.`] };
  return report(rec, file, branch);
}

/** Review the commit of `branch` (HEAD when ""), or with `finding` write its reason.
 * `ownerYes` (#345): the owner's yes to review more than 50 parts, for exactly this commit.
 * @param {CliDeps} deps @param {string} branch
 * @param {{ finding?: string, reason?: string, ownerYes?: string }} [opts] @returns {Promise<CliOut>} */
export async function securityReview(deps, branch, opts = {}) {
  const { git } = deps;
  const commit = commitOf(git, branch ? `refs/heads/${branch}` : "HEAD");
  if (!commit) return { code: 1, lines: [`STOP — ${branch ? `the branch ${branch}` : "HEAD"} could not be read as a commit.`] }; // prettier-ignore
  if (opts.ownerYes !== undefined) {
    const no = ownerYesRefusal(opts.ownerYes, commit);
    if (no) return { code: 1, lines: [no] };
    deps = { ...deps, ownerYes: opts.ownerYes };
  }
  const file = recordPath(git, commit);
  const rec = file ? readRecord(file, commit) : "broken";
  if (rec === "broken") return { code: 1, lines: [`STOP — the private file of ${commit.slice(0, 7)} (${file || "git folder"}) cannot be read; delete it and review again.`] }; // prettier-ignore
  if (opts.finding === undefined) return review(deps, branch, commit, file, rec);
  if (!rec) return { code: 1, lines: [`STOP — ${commit.slice(0, 7)} has no finished review; run \`${reviewCommand(branch)}\` first.`] }; // prettier-ignore
  const stop = otherComparison(deps, branch, commit, rec);
  return stop ?? writeReason(file, rec, opts.finding, opts.reason ?? "", branch);
}

/** A refusal when the saved review `rec` is not of the comparison the branch has now (target
 * branch, target commit, merge base; #276), so no reason is written on it; null when it is.
 * @param {CliDeps} deps @param {string} branch @param {string} commit @param {ReviewRecord} rec
 * @returns {CliOut | null} */
function otherComparison(deps, branch, commit, rec) {
  const run = reviewCommand(branch);
  if (rec.rules !== REVIEW_RULES) return { code: 1, lines: [`STOP — the saved review of ${commit.slice(0, 7)} was made under older review rules; no reason was written. Run \`${run}\` first, then give the reason.`] }; // prettier-ignore
  const { name, remote } = branchOf(deps.git, branch);
  const t = targetOf(deps, name, remote, commit);
  if ("why" in t) return { code: 1, lines: [`STOP — the saved review of ${commit.slice(0, 7)} cannot be checked against its target (${t.why}); no reason was written. Run \`${run}\` again later.`] }; // prettier-ignore
  if (sameComparison(rec, t)) return null;
  return { code: 1, lines: [`STOP — the saved review of ${commit.slice(0, 7)} was made against another comparison than ${remote}/${t.target} at ${t.targetCommit.slice(0, 7)} (merge base ${t.base.slice(0, 7)}); no reason was written. Run \`${run}\` first, then give the reason.`] }; // prettier-ignore
}

/** A saved result counts only for exactly the comparison it was made for (#276): its commit (the
 * file's name, checked by readRecord), target branch, target commit and merge base, and only
 * under the current review rules (#303).
 * @param {ReviewRecord} rec @param {{ target: string, targetCommit: string, base: string }} t */
const sameComparison = (rec, t) => rec.rules === REVIEW_RULES && rec.targetBranch === t.target && rec.target === t.targetCommit && rec.base === t.base; // prettier-ignore

/** The target branch of `name`, fetched fresh, its commit and the merge base with `commit`; or
 * why not. @param {CliDeps} deps @param {string} name @param {string} remote @param {string} commit
 * @returns {{ target: string, targetCommit: string, base: string } | { why: string }} */
function targetOf(deps, name, remote, commit) {
  const { git } = deps;
  /** @type {string} */ let target;
  try {
    target = deps.target(name, remote);
  } catch (e) {
    return { why: `its target branch could not be read (${e instanceof Error ? e.message : String(e)})` }; // prettier-ignore
  }
  const fetched = git(["fetch", "--quiet", remote, `+refs/heads/${target}:refs/remotes/${remote}/${target}`]); // prettier-ignore
  if (fetched.status !== 0) return { why: `${remote}/${target} could not be fetched (offline?)` };
  const targetCommit = commitOf(git, `refs/remotes/${remote}/${target}`);
  const mb = targetCommit ? git(["merge-base", targetCommit, commit]) : null;
  const base = mb?.status === 0 ? mb.out.trim() : "";
  return base ? { target, targetCommit, base } : { why: `no common commit with ${remote}/${target}` }; // prettier-ignore
}

/** The branch's name (`branch`, else the current one) and its remote: its configured one, else
 * the only remote, else origin. @param {GitRun} git @param {string} branch */
function branchOf(git, branch) {
  const name = branch || git(["branch", "--show-current"]).out.trim();
  const remoteOut = name ? git(["config", `branch.${name}.remote`]).out.trim() : "";
  const remotes = git(["remote"]).out.split("\n").filter(Boolean);
  return { name, remote: remoteOut || (remotes.length === 1 ? (remotes[0] ?? "origin") : "origin") }; // prettier-ignore
}

/** The run itself: what needs no review, target, the saved result when it is of exactly this
 * comparison, else Claude and the file.
 * @param {CliDeps} deps @param {string} branch @param {string} commit @param {string} file
 * @param {ReviewRecord | null} saved @returns {Promise<CliOut>} */
async function review(deps, branch, commit, file, saved) {
  const { git } = deps;
  const { name, remote } = branchOf(git, branch);
  // What needs no review is told before any network read: the same reader the push check uses.
  const why = exemptWhy(git, { old: name ? `refs/remotes/${remote}/${name}` : "", remote, branch: name }, commit); // prettier-ignore
  if (why === null) return unfinished("git could not tell what the push sends", branch);
  if (why) return { code: 0, lines: [`security review of ${commit.slice(0, 7)}: not needed (${why}); Claude was not started. PASS.`] }; // prettier-ignore
  const t = targetOf(deps, name, remote, commit);
  if ("why" in t) return unfinished(t.why, branch);
  if (saved && sameComparison(saved, t)) return report(saved, file, branch);
  const names = git(["diff", "--name-only", t.base, commit]);
  if (names.status !== 0) return unfinished("git could not read the diff against the target", branch); // prettier-ignore
  // One review per commit (#345): the lock first; a review that ran meanwhile left its result.
  const lock = takeReviewLock(file, commit, deps.lock);
  if ("holder" in lock) return { code: 1, lines: [`STOP — a security review of ${commit.slice(0, 7)} runs already (pid ${lock.holder.pid}, since ${lock.holder.since}). Nothing was started; when it ends, run \`${reviewCommand(branch)}\` again: its saved result is used.`] }; // prettier-ignore
  try {
    const done = readRecord(file, commit);
    if (done && done !== "broken" && sameComparison(done, t)) return report(done, file, branch);
    return await fresh(deps, { branch, commit, file, remote, t, any: names.out.trim() !== "" });
  } finally {
    lock.release();
  }
}

/** Claude's review of the commit (none on an empty diff), saved, and its report.
 * @param {CliDeps} deps
 * @param {{ branch: string, commit: string, file: string, remote: string, t: { target: string, targetCommit: string, base: string }, any: boolean }} o
 * @returns {Promise<CliOut>} */
async function fresh(deps, { branch, commit, file, remote, t, any }) {
  const { target, targetCommit, base } = t;
  const at = deps.now().toISOString();
  // An empty net diff (a change and its full revert) is a finished review with no findings, saved
  // like any other, so the push gate accepts it.
  const rec = any
    ? await claudeRecord(deps, { commit, base, target, targetCommit, gitDir: path.dirname(path.dirname(file)) }, at) // prettier-ignore
    : { commit, target: targetCommit, targetBranch: target, base, rules: REVIEW_RULES, at, claude: "", usage: {}, findings: [], noRun: `the diff against ${remote}/${target} is empty; Claude was not started` }; // prettier-ignore
  if (typeof rec === "string") return unfinished(rec, branch);
  if ("ask" in rec) return askOut(rec.ask, commit, branch, deps.askAbove ?? ASK_ABOVE);
  if (!saveFile(path.dirname(file), path.basename(file), `${JSON.stringify(rec, null, 2)}\n`))
    return { code: 1, lines: [`STOP — ${file} could not be written; nothing may be pushed.`] };
  return report(rec, file, branch);
}

/** The record of Claude's finished review, why it did not finish, or the parts to run when the
 * owner is asked first (#345).
 * @param {CliDeps} deps @param {Parameters<typeof runReview>[1]} c @param {string} at
 * @returns {Promise<ReviewRecord | string | { ask: number }>} */
async function claudeRecord(deps, c, at) {
  /** @type {Awaited<ReturnType<typeof runReview>>} */ let r;
  try {
    r = await runReview(deps, c);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  if (!r.ok) return "ask" in r && typeof r.ask === "number" ? { ask: r.ask } : r.why;
  return { commit: c.commit, target: c.targetCommit, targetBranch: c.target, base: c.base, rules: REVIEW_RULES, at, claude: r.claude, usage: r.usage, findings: r.findings, ...(r.parts > 1 ? { parts: r.parts } : {}) }; // prettier-ignore
}

/** The target branch of `branch`: its open pull request's base, else the issue branch's own base,
 * else the dev branch of the way of working, else the remote's default branch. THROWS when the
 * pull request cannot be read. @param {GitRun} git @param {import("./issuekit-lib.js").Flags} flags
 * @param {string} branch @param {string} remote */
function realTarget(git, flags, branch, remote) {
  const repos = verbRepos(flags);
  const doctrine = branchDoctrine(process.cwd());
  const open = readOpenPr(repos.code, branch);
  if (open.state === "unreadable") throw new Error(open.reason);
  const prBase = open.state === "open" ? prGateFacts(repos.code, open.pr).base : undefined;
  const { base } = rangeBase(prBase, open, branch, doctrine, ownListRepoNames(process.cwd()));
  if (base || doctrine?.dev) return base ?? doctrine?.dev ?? "";
  const head = git(["symbolic-ref", "--short", `refs/remotes/${remote}/HEAD`]).out.trim();
  if (!head) throw new Error(`no way of working and no ${remote}/HEAD`);
  return head.slice(remote.length + 1);
}

/** `issuekit security-review [branch] [--owner-yes <commit>] [--finding <id> --reason "<text>"]`.
 * @param {string[]} pos @param {import("./issuekit-lib.js").Flags} flags */
export async function cmdSecurityReview(pos, flags) {
  enterCodeFolder();
  const git = gitIn(process.cwd());
  /** @type {CliDeps} */
  const deps = { git, runClaude: spawnClaude, env: process.env, now: () => new Date(), target: (b, r) => realTarget(git, flags, b, r), signal: stopWithProcess(), onPart: (n, m) => { console.log(partLine(n, m)); } }; // prettier-ignore
  const finding = str(flags.finding);
  const yes = flags["owner-yes"] === undefined ? {} : { ownerYes: str(flags["owner-yes"]) ?? "" };
  const out = await securityReview(deps, pos[0] ?? "", finding === undefined ? yes : { finding, reason: str(flags.reason) ?? "" }); // prettier-ignore
  for (const l of out.lines) (out.code ? console.error : console.log)(l);
  if (out.code) process.exit(1);
}
