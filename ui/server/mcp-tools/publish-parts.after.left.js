// What a cleanup left behind once the merge is a fact (#320): a local worktree and branch that hold no
// work outside the merged pull request are removed here, by the functions `issuekit cleanup --apply`
// removes a proven one with. What stays is a warning that names it and why, never a command: the main
// session may not run one, and a branch on origin is deleted by publish-parts.branch.js only.
// Anything not proven so keeps the part blocked, and nothing is removed.
import { prTargetOf } from "../cli/issue-landing.js";
import {
  applyLocal,
  applyTree,
  parseWorktrees,
  sweepRemovedTrees,
} from "../cli/issuekit-cleanup.js";
import { LEVELS } from "./publish-parts.branch.js";
import { lanes } from "./publish-parts.pr.js";

/** @typedef {import("./publish-parts.io.js").Io} Io */
/** @typedef {import("./publish-parts.io.js").PublishCtx} PublishCtx */
/** @typedef {import("../cli/issuekit-cleanup.js").Item} Item */
/** The proven leftovers of the branch: its worktrees (`why`: why one stays, "" when it may go), its
 * local ref, whether the main checkout is on it, and whether it is still on origin.
 * @typedef {{ trees: { item: Item, why: string }[], local: Item | null, inMain: boolean, onOrigin: boolean }} Own */
/** `done`: what this step removed or moved; `left`: what stays, one line each.
 * @typedef {{ done: string[], left: string[] }} Fixed */

/** A git reader in the main checkout: `read` throws when git fails, `within` answers whether commit
 * `a` is part of commit `b` (not known: no). @param {Io} x @param {PublishCtx} ctx */
function gitOf(x, ctx) {
  const run = (/** @type {string[]} */ args) => x.run("git", args, { cwd: ctx.mainDir });
  return {
    run,
    read: async (/** @type {string[]} */ ...args) => {
      const r = await run(args);
      if (r.code !== 0) throw new Error(`git ${args[0]} failed`);
      return r.stdout.trim();
    },
    within: async (/** @type {string} */ a, /** @type {string} */ b) =>
      a === b || (await run(["merge-base", "--is-ancestor", a, b])).code === 0,
  };
}

/** Stops the proof: a leftover may hold unmerged work. @param {unknown} ok @returns {asserts ok} */
function must(ok) {
  if (!ok) throw new Error("not proven");
}

/** The commit GitHub shows the issue's pull request merged at, from its branch into the branch this
 * run publishes to. `ctx.merged` is not enough: a merge queue merges later.
 * @param {Io} x @param {PublishCtx} ctx @returns {Promise<string>} */
async function mergedHead(x, ctx) {
  must(ctx.pr);
  const v = /** @type {{ state?: unknown, headRefOid?: unknown, headRefName?: unknown, baseRefName?: unknown } | null} */ (
    await x.ghJson(["pr", "view", String(ctx.pr), "--json", "state,headRefOid,headRefName,baseRefName"], ctx.mainDir)); // prettier-ignore
  const target = ctx.ways ? prTargetOf(ctx.ways) : lanes(ctx).main;
  must(v?.state === "MERGED" && v.headRefName === ctx.branch && v.baseRefName === target);
  const sha = String(v.headRefOid).toLowerCase();
  must(/^[0-9a-f]{40}$/.test(sha));
  return sha;
}

/** @typedef {ReturnType<typeof gitOf>["read"]} Read */
/** Why worktree `path` stays though `git status` shows no change: tracked files git was told not to
 * check may be edited; "" when there are none. @param {Read} read @param {string} path */
async function hidden(read, path) {
  const n = (await read("-C", path, "ls-files", "-v")).split("\n").filter((l) => /^(S|[a-z]) /.test(l)).length; // prettier-ignore
  return n ? `it holds ${n} ${n === 1 ? "file" : "files"} git was told not to check` : "";
}

/** The ignored files and folders that go with worktree `path`, as `issuekit cleanup` removes them
 * too, for the line that says it was removed. @param {Read} read @param {string} path */
async function ignoredIn(read, path) {
  const status = await read("-C", path, "status", "--porcelain", "--ignored", "--untracked-files=normal"); // prettier-ignore
  const n = status.split("\n").filter((l) => l.startsWith("!! ")).length;
  return n ? ` with ${n} ignored ${n === 1 ? "file or folder" : "files or folders"}` : "";
}

/** The branch's own leftovers; throws when one of them holds, or may hold, a commit or a file the
 * merged pull request does not. @param {Io} x @param {PublishCtx} ctx @returns {Promise<Own>} */
async function ownLeft(x, ctx) {
  const { read, within } = gitOf(x, ctx);
  const { main, develop } = lanes(ctx);
  const b = ctx.branch;
  must(![main, develop, ...LEVELS].includes(b));
  const merged = await mergedHead(x, ctx);
  /** @type {Own} */ const own = { trees: [], local: null, inMain: false, onOrigin: false };
  const item = (/** @type {Item["kind"]} */ kind, /** @type {string} */ name, /** @type {string} */ sha) => ({ kind, name, sha, mark: "merged", detail: "", removable: true }); // prettier-ignore
  const trees = parseWorktrees(await read("worktree", "list", "--porcelain"));
  for (const [i, t] of trees.entries()) {
    if (t.branch !== b && (i === 0 || t.path !== ctx.worktree)) continue;
    const head = await read("-C", t.path, "rev-parse", "HEAD");
    must(await within(head, merged));
    must(!(await read("-C", t.path, "status", "--porcelain", "--untracked-files=all")));
    if (i === 0) own.inMain = true;
    else {
      const why = t.locked ? "it is locked" : await hidden(read, t.path);
      const detail = await ignoredIn(read, t.path);
      own.trees.push({ item: { ...item("worktree", t.path, head), detail }, why });
    }
  }
  if (await read("branch", "--list", b)) {
    const tip = await read("rev-parse", `refs/heads/${b}`);
    must(await within(tip, merged));
    own.local = item("local", b, tip);
  }
  const tip = (await read("ls-remote", "--heads", "origin", `refs/heads/${b}`)).split("\t")[0];
  must(!tip || (await within(tip, merged)));
  own.onOrigin = !!tip;
  return own;
}

/** Why an item stays, from the mark the remove functions gave it. @param {Item} i */
const whyKept = (i) => i.mark.replace(/^kept: /, "");

/** Removes the proven worktrees that may go, then the local branch; a worktree that stays keeps the
 * branch, in the same line. @param {PublishCtx} ctx @param {Own} own @returns {Promise<Fixed>} */
async function removeOwn(ctx, own) {
  /** @type {Fixed} */ const out = { done: [], left: [] };
  const stay = (/** @type {string} */ path, /** @type {string} */ why) =>
    out.left.push(own.local ? `worktree ${path} and its local branch ${own.local.name} stay: ${why}` : `worktree ${path} stays: ${why}`); // prettier-ignore
  for (const { item, why } of own.trees) {
    const r = why ? null : applyTree(item, ctx.mainDir);
    if (r?.mark !== "removed") {
      stay(item.name, r ? whyKept(r) : why);
      continue;
    }
    out.done.push(`removed worktree ${item.name}${item.detail}`, ...(await sweepRemovedTrees([r])));
  }
  if (!own.local || out.left.length) return out;
  const { name } = own.local;
  if (own.inMain)
    out.left.push(`local branch ${name} stays: it is checked out in the main checkout`);
  else {
    const r = applyLocal(own.local, new Set(), ctx.mainDir);
    if (r.mark === "removed") out.done.push(`removed local branch ${name} (${r.detail})`);
    else out.left.push(`local branch ${name} stays: ${whyKept(r)}`);
  }
  return out;
}

/** Nothing local is touched: origin did not take the delete. @param {Own} own @returns {Fixed} */
function keepOwn(own) {
  const names = [...own.trees.map((t) => `worktree ${t.item.name}`), ...(own.local ? [`local branch ${own.local.name}`] : [])]; // prettier-ignore
  return { done: [], left: names.map((n) => `${n} stays: origin did not delete the branch`) };
}

/** The local main behind origin, proven to have no commit of its own: moved up when no checkout is on
 * it (a fetch git takes only as a fast-forward), else a line.
 * @param {Io} x @param {PublishCtx} ctx @param {string} main @param {Fixed} out */
async function levelMain(x, ctx, main, out) {
  const { run, read } = gitOf(x, ctx);
  const open = parseWorktrees(await read("worktree", "list", "--porcelain")).some((t) => t.branch === main); // prettier-ignore
  const moved = !open && (await run(["fetch", "origin", `${main}:${main}`])).code === 0;
  if (moved) out.done.push(`moved the local ${main} up to origin/${main}`);
  else out.left.push(`the local ${main} is behind origin/${main}: ${open ? "it is checked out, so it was not moved" : "origin could not be fetched"}`); // prettier-ignore
}

/** Clears what a cleanup left, or null (nothing touched) when a leftover holds, or may hold,
 * unmerged work. `branchToo`: the issue's branch and worktree must be gone too. `gone`: what
 * deleteMergedBranch said of the branch on origin.
 * @param {Io} x @param {PublishCtx} ctx @param {boolean} branchToo
 * @param {import("./publish-parts.branch.js").BranchDelete} gone @returns {Promise<Fixed | null>} */
export async function leftoverFix(x, ctx, branchToo, gone) {
  const { read, within } = gitOf(x, ctx);
  const { main } = lanes(ctx);
  /** @type {Own | null} */ let own = null;
  /** @type {boolean} */ let behind;
  try {
    if (branchToo && ctx.branch !== main) own = await ownLeft(x, ctx);
    const local = await read("rev-parse", `refs/heads/${main}`);
    const remote = await read("rev-parse", `refs/remotes/origin/${main}`);
    behind = local !== remote;
    must(!behind || (await within(local, remote)));
  } catch {
    return null;
  }
  /** @type {Fixed} */ let out = { done: [], left: [] };
  if (own) out = gone.refused ? keepOwn(own) : await removeOwn(ctx, own);
  if (own?.onOrigin) out.left.push(`branch ${ctx.branch} is still on origin: ${gone.why || "it was not deleted"}`); // prettier-ignore
  if (behind) await levelMain(x, ctx, main, out);
  return out;
}
