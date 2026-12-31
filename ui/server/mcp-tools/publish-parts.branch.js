// The delete of the merged branch on origin (#202), in the cleanup part: exactly one branch, the one
// this publish run pushed, at exactly the commit this run merged. Both are facts the push and merge
// parts recorded in this call (`ctx.pushed`, `ctx.merged`); a name or a content never proves a merge.
import { branchIsForIssue } from "../../lib/branch-issue.js";
import { issueLabel, parseIssueRef } from "../../lib/issue-ref.js";
import { prTargetOf } from "../cli/issue-landing.js";
import { ownerPushRefusal } from "../cli/issuekit-remote.js";
import { issueNum, refusalText } from "./publish-parts.io.js";
import { lanes } from "./publish-parts.pr.js";
import { landingOf } from "./publish-parts.after.tip.js";
import { markLanded } from "../../lib/own-folder-changes.js";
import { ownProjectOf } from "../cli/issuekit-worktree.own.js";

/** @typedef {import("./publish-parts.io.js").Io} Io */
/** @typedef {import("./publish-parts.io.js").PublishCtx} PublishCtx */
/** Names of a level in any project, besides its configured ones. */
export const LEVELS = ["main", "master", "develop", "trunk"];

/** `why`: why the branch stays on origin, "" when it is gone.
 * `refused`: the delete was sent and origin did not take it.
 * @typedef {{ why: string, refused?: boolean }} BranchDelete */

/** Why the remote named origin is not one repository for reads and writes, or "". The delete goes to
 * the push address, the proof was read at the fetch address. @param {Io} x @param {string} cwd */
async function twoAddresses(x, cwd) {
  const from = await x.gitOut(["remote", "get-url", "--all", "origin"], cwd);
  const to = await x.gitOut(["remote", "get-url", "--push", "--all", "origin"], cwd);
  if (!from || !to) return "the address of origin could not be read";
  return from === to && !from.includes("\n") ? "" : "origin has a separate push address, so the repository read is not the one written"; // prettier-ignore
}

/** Why GitHub's own records do not show the run's pull request merged, or "": it must read as
 * merged at the commit, from this repository, into the branch this run publishes to. An answer
 * that cannot be read shows nothing. @param {Io} x @param {PublishCtx} ctx
 * @param {{ branch: string, sha: string }} m @returns {Promise<{ why: string, into?: string }>} */
export async function mergedAt(x, ctx, { branch, sha }) {
  const v = /** @type {{ state?: unknown, headRefOid?: unknown, headRefName?: unknown, baseRefName?: unknown, isCrossRepository?: unknown } | null} */ (
    await x.ghJson(["pr", "view", String(ctx.pr), "--json", "state,headRefOid,headRefName,baseRefName,isCrossRepository"], ctx.mainDir)); // prettier-ignore
  const same = v?.state === "MERGED" && v.headRefName === branch && v.isCrossRepository === false && String(v.headRefOid).toLowerCase() === sha; // prettier-ignore
  if (!same) return { why: `pull request #${ctx.pr} does not read as merged at ${sha.slice(0, 7)}` }; // prettier-ignore
  const target = ctx.ways && prTargetOf(ctx.ways);
  if (!target) return { why: "no way of working is recorded, so its target is not known" };
  if (v.baseRefName !== target) return { why: `pull request #${ctx.pr} went into ${String(v.baseRefName)}, not ${target}` }; // prettier-ignore
  return { why: "", into: target };
}

/** Is commit `a` an ancestor of (or equal to) `b` in the main checkout? A commit not there: no.
 * @param {Io} x @param {PublishCtx} ctx @param {string} a @param {string} b */
const isAncestor = async (x, ctx, a, b) =>
  (await x.run("git", ["merge-base", "--is-ancestor", a, b], { cwd: ctx.mainDir })).code === 0;

/** @param {unknown} s */
const oid = (s) => (typeof s === "string" && /^[0-9a-f]{40}$/i.test(s) ? s.toLowerCase() : "");

/** The develop → main pull requests merge-main may have merged: the one the chain recorded
 * (`ctx.mainPr`, read by its number), else, as on a resume after merge-main, the merged ones from
 * develop into main. @param {Io} x @param {PublishCtx} ctx @returns {Promise<unknown[]>} */
async function mainPrsOf(x, ctx) {
  const { develop, main } = lanes(ctx);
  const fields = "number,state,headRefOid,headRefName,baseRefName,mergeCommit";
  if (ctx.mainPr) return [await x.ghJson(["pr", "view", String(ctx.mainPr), "--json", fields], ctx.mainDir)]; // prettier-ignore
  const rows = await x.ghJson(["pr", "list", "--base", main, "--head", develop, "--state", "merged", "--json", fields, "--limit", "20"], ctx.mainDir); // prettier-ignore
  return Array.isArray(rows) ? /** @type {unknown[]} */ (rows) : [];
}

/** The second hop of the develop way: a develop → main pull request GitHub shows merged, whose head
 * holds the issue's develop merge `m` and whose own merge commit is in origin's main. Its merge
 * kind (squash, merge, rebase) does not matter. @param {Io} x @param {PublishCtx} ctx @param {string} m */
async function promotedToMain(x, ctx, m) {
  const { develop, main } = lanes(ctx);
  for (const raw of await mainPrsOf(x, ctx)) {
    const p = /** @type {{ state?: unknown, headRefOid?: unknown, headRefName?: unknown, baseRefName?: unknown, mergeCommit?: { oid?: unknown } } | null} */ (raw); // prettier-ignore
    const head = oid(p?.headRefOid);
    const landed = oid(p?.mergeCommit?.oid);
    if (p?.state !== "MERGED" || p.baseRefName !== main || p.headRefName !== develop || !head || !landed) continue; // prettier-ignore
    if ((await isAncestor(x, ctx, m, head)) && (await isAncestor(x, ctx, landed, `refs/remotes/origin/${main}`))) return true; // prettier-ignore
  }
  return false;
}

/** Does origin's main carry the issue's pull request (#334)? GitHub shows it (`ctx.pr`) merged at
 * the head the chain holds into the way's target (mergedAt), with its merge commit M (landingOf);
 * after a fetch, M is in origin's main (pr-into-main), or on the develop way a merged develop →
 * main pull request carried M to main (promotedToMain). A merge queue, a develop merge not yet on
 * main, or any read that fails: no. @param {Io} x @param {PublishCtx} ctx */
async function mainCarries(x, ctx) {
  if (!ctx.pr || !ctx.head) return false;
  const into = (await mergedAt(x, ctx, { branch: ctx.branch, sha: ctx.head })).into;
  if (!into) return false;
  const landing = await landingOf(x, ctx);
  if (!("sha" in landing) || !landing.sha) return false;
  const { develop, main } = lanes(ctx);
  const lanesToFetch = into === main ? [main] : [main, develop];
  if ((await x.run("git", ["fetch", "-q", "origin", ...lanesToFetch], { cwd: ctx.mainDir })).code !== 0) return false; // prettier-ignore
  if (into === main) return isAncestor(x, ctx, landing.sha, `refs/remotes/origin/${main}`);
  return promotedToMain(x, ctx, landing.sha);
}

/** Mark the repo's own folder changes the issue took landed, so `issuekit cleanup` updates the
 * folder (#334): a squash merge leaves no other trace of them. Only when origin's main is seen to
 * carry the issue (mainCarries); the caller runs it only when the issue's stop lands on main. This
 * call need not have merged it itself: a publish resumed after the merge, or with no tree, has `pr`
 * and `head` from the done checks or the Publish check. Not confirmed: nothing is marked and the
 * folder waits for a later issue. Not saved (another process holds the list): the next cleanup
 * judges by content alone. @param {Io} x @param {PublishCtx} ctx */
export async function landOwnChanges(x, ctx) {
  if (!(await mainCarries(x, ctx))) return;
  const { projectDir, repo } = ownProjectOf(ctx.mainDir);
  markLanded(projectDir, repo, issueNum(ctx));
}

/** Why GitHub's own records do not allow the delete, or "": the run's pull request merged
 * (`merged`, mergedAt's answer), and no open pull request may have the branch as its head or base.
 * An answer that cannot be read allows nothing.
 * @param {Io} x @param {PublishCtx} ctx @param {string} branch @param {string} merged */
async function stillUsed(x, ctx, branch, merged) {
  if (merged) return merged;
  for (const side of ["--head", "--base"]) {
    const open = await x.ghJson(["pr", "list", side, branch, "--state", "open", "--json", "number"], ctx.mainDir); // prettier-ignore
    if (!Array.isArray(open)) return "its open pull requests could not be read";
    if (open.length) return "an open pull request uses it";
  }
  return "";
}

/** Why the project leaves the delete to the owner, or "". A settings file that cannot be read allows
 * nothing. @param {typeof ownerPushRefusal} refusal @param {string} dir */
function ownersWrite(refusal, dir) {
  try {
    return refusal(dir, "Deleting the merged branch") ? "the owner deletes it (github.noAgentPush)" : ""; // prettier-ignore
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Is `branch` the issue's own work branch by the tool's one naming rule (branchIsForIssue)? A repo
 * key's number names it only in the key's own repo, the child the chain runs in.
 * @param {PublishCtx} ctx @param {string} branch */
function isWorkBranch(ctx, branch) {
  const repo = parseIssueRef(ctx.issue)?.repo;
  return branchIsForIssue(branch, issueNum(ctx), { inHome: !!repo && ctx.child?.toLowerCase() === repo }); // prettier-ignore
}

/** Why the run's own facts do not allow the delete, or "": this call pushed the branch to origin and
 * merged it, it is no level of the project, and it is the issue's work branch. Reads nothing.
 * @param {PublishCtx} ctx */
function notOurs(ctx) {
  const { merged: m, pushed: p, branch } = ctx;
  if (!m || !p || ctx.adopted || p.branch !== m.branch || m.branch !== branch) return "this publish call did not both push and merge it"; // prettier-ignore
  const { main, develop } = lanes(ctx);
  if ([main, develop, ...LEVELS].includes(branch)) return "it is a level of this project, not a work branch"; // prettier-ignore
  if (!isWorkBranch(ctx, branch)) return `it is not the work branch of ${issueLabel(ctx.issue)}`;
  return p.remote === "origin" ? "" : `it was pushed to ${p.remote}, not origin`;
}

/** Why origin's default branch does not allow the delete, or "".
 * @param {Io} x @param {string} cwd @param {string} ref */
async function isDefault(x, cwd, ref) {
  const said = await x.gitOut(["ls-remote", "--symref", "origin", "HEAD"], cwd);
  const def = /^ref: (refs\/heads\/\S+)\tHEAD$/m.exec(said)?.[1];
  if (!def) return "the default branch of origin could not be read";
  return def === ref ? "it is the default branch of origin" : "";
}

/** Deletes the run's own merged branch on origin, by a push that origin takes only while the branch
 * is still at the merged commit (the lease). Nothing is sent unless this call both pushed and merged
 * the issue's own work branch (notOurs) and git and GitHub show it still so.
 * @param {Io} x @param {PublishCtx} ctx @param {typeof ownerPushRefusal} [ownerRefusal]
 * @returns {Promise<BranchDelete>} */
export async function deleteMergedBranch(x, ctx, ownerRefusal = ownerPushRefusal) {
  const other = notOurs(ctx);
  const m = ctx.merged;
  if (other || !m) return { why: other };
  return deleteIt(x, ctx, m, ownerRefusal, (await mergedAt(x, ctx, m)).why);
}

/** The delete itself, once the merge was read (`merged`: why it is not confirmed, or "").
 * @param {Io} x @param {PublishCtx} ctx @param {{ branch: string, sha: string }} m
 * @param {typeof ownerPushRefusal} ownerRefusal @param {string} merged @returns {Promise<BranchDelete>} */
async function deleteIt(x, ctx, m, ownerRefusal, merged) {
  const ref = `refs/heads/${m.branch}`;
  const tip = await x.run("git", ["ls-remote", "--heads", "origin", ref], { cwd: ctx.mainDir });
  if (tip.code !== 0) return { why: "origin could not be read" };
  if (!tip.stdout.trim()) return { why: "" };
  if (tip.stdout.trim() !== `${m.sha}\t${ref}`) return { why: `it is no longer at the merged commit ${m.sha.slice(0, 7)}` }; // prettier-ignore
  const why =
    ownersWrite(ownerRefusal, ctx.mainDir) ||
    (await twoAddresses(x, ctx.mainDir)) ||
    (await isDefault(x, ctx.mainDir, ref)) ||
    (await stillUsed(x, ctx, m.branch, merged));
  if (why) return { why };
  const r = await x.run("git", ["push", "--porcelain", `--force-with-lease=${ref}:${m.sha}`, "origin", `:${ref}`], { cwd: ctx.mainDir }); // prettier-ignore
  if (r.code === 0) return { why: "" };
  const said = r.stdout.split("\n").find((l) => l.startsWith("!")) ?? refusalText(r).split("\n")[0];
  return { why: `origin did not delete it: ${(said ?? "").replaceAll("\t", " ")}`, refused: true };
}
