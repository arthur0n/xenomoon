// The publish tool at a workspace of 2+ repos (#198): the single-tree chain once per repo, in
// manifest order, each with its own ctx (`child`), way of working and blocked/review state; a repo
// that takes part with no tree any more but a merged pull request runs its no-tree parts in its main
// checkout. The first failure stops the call; the board moves once, after every repo went through.

import { issueLabel } from "../../lib/issue-ref.js";

/** @typedef {import("./publish-tool.js").Deps} Deps */
/** @typedef {import("../cli/issue-tree.js").RepoTree} RepoTree */
/** @typedef {import("../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../lib/types.js").BlockedRecord} BlockedRecord */
/** @typedef {import("../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("../features/tasks/publish-chain.js").ChainResult} ChainResult */
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../features/tasks/publish-check.repos.js").RepoFacts} RepoFacts */
/** @typedef {import("../cli/how-far.js").HowFar} HowFar */
/** @typedef {{ issue: string, state: FlowState, again: boolean, howFar: HowFar,
 *   progress?: import("./publish-progress.js").Progress }} RunOpts */
/** @typedef {{ end: ChainResult, exit: string, note: string, prior: BlockedRecord | undefined, rejected: string }} RunEnd */
/** What publish-tool.js hands over (no import back, so no cycle).
 * @typedef {{
 *   unchanged: (state: FlowState, head: string, retry: boolean, repo?: string) => string | null,
 *   partsOf: (d: Deps, issue: string, ways: WaysOfWorking | null, howFar: HowFar) => ChainPart[] | string,
 *   retry: () => void,
 *   runTree: (d: Deps, o: RunOpts, tree: RepoTree, parts: ChainPart[], ways: WaysOfWorking | null, prior: BlockedRecord | undefined) => Promise<RunEnd>,
 *   settle: (d: Deps, issue: string, head: string, res: ChainResult, exit: string, prior: BlockedRecord | undefined, note?: string, repo?: string) => string,
 *   bareParts: (d: Deps, ways: WaysOfWorking | null, howFar: HowFar) => ChainPart[],
 *   bareRun: (d: Deps, parts: ChainPart[], ctx: import("./publish-parts.io.js").PublishCtx) => Promise<ChainResult>,
 *   landed: (d: Deps, res: ChainResult, ways: WaysOfWorking | null, howFar: HowFar) => Promise<[ChainResult, string, string]>,
 * }} Kit */
/** One repo's run: its name, the head its refusals are saved against, and the run itself.
 * @typedef {{ repo: string | undefined, head: string, run: (prior: BlockedRecord | undefined) => Promise<RunEnd> }} Item */

/** `text` said of `repo`: the one way a line names its repo. @param {string | undefined} repo
 * @param {string} text */
export const named = (repo, text) => (repo ? `${repo} · ${text}` : text);

/** A repo's way of working: its own block, else the workspace parent's (as `branchDoctrine`).
 * @param {Deps} d @param {RepoTree} tree @returns {WaysOfWorking | null} */
const waysOf = (d, tree) => d.readWays(tree.main) ?? d.readWays(d.projectDir);

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

const NOTHING_RUN = "Nothing was run.";

/** Each tree's way and parts, or the refusal (named) that stops the call before anything runs:
 * a refusal that stands unchanged on that repo's head, an unreadable way, no step allowed.
 * @param {RepoTree[]} trees @param {RunOpts} o @param {Deps} d @param {Kit} kit
 * @returns {string | Item[]} */
function planTrees(trees, o, d, kit) {
  /** @type {Item[]} */ const out = [];
  for (const tree of trees) {
    const same = kit.unchanged(o.state, tree.head, o.again, tree.repo);
    if (same) return named(tree.repo, same);
    let ways;
    try {
      ways = waysOf(d, tree);
    } catch (e) {
      return named(tree.repo, `publish refused: the way of working of ${issueLabel(o.issue)} cannot be read: ${why(e)}. ${NOTHING_RUN}`); // prettier-ignore
    }
    const parts = kit.partsOf(d, o.issue, ways, o.howFar);
    if (typeof parts === "string") return named(tree.repo, parts);
    const run = (/** @type {BlockedRecord | undefined} */ prior) => kit.runTree(d, o, tree, parts, ways, prior); // prettier-ignore
    out.push({ repo: tree.repo, head: tree.head, run });
  }
  return out;
}

/** The repos of the board's Publish check (`repos`, one per child) and its failed reads.
 * @param {Deps} d @param {string} issue @returns {{ list: RepoFacts[], errors: string[] }} */
function readRepos(d, issue) {
  try {
    const f = d.readFacts(issue, d.projectDir);
    return { list: f.repos ?? [], errors: f.errors };
  } catch (e) {
    return { list: [], errors: [`the pull requests cannot be read: ${why(e)}`] };
  }
}

/** A repo that takes part with no tree: its no-tree parts (the review of its merged pull request
 * when none passed, #348; deploy check, cleanup) in its main checkout, with the branch and pull
 * requests the check read, and the kept review (its own repo's only, reviewIsOf); an open pull request (or nothing
 * merged) stops the call naming the repo: nothing guesses a checkout.
 * @param {RepoFacts} r @param {RunOpts} o @param {Deps} d @param {Kit} kit @returns {string | Item} */
function planBare(r, o, d, kit) {
  const f = r.facts;
  if (!r.merged) {
    const what = f.pr ? `its pull request #${f.pr.number} is open` : "nothing of it is merged";
    return named(r.child, `publish refused: ${what} and ${r.child} has no tree of ${issueLabel(o.issue)} (\`issuekit worktree ${o.issue}\` in ${r.child} makes it). ${NOTHING_RUN}`); // prettier-ignore
  }
  const head = [f.pr?.headRefOid, f.mainCommit].find(Boolean) ?? "unknown";
  const same = kit.unchanged(o.state, head, o.again, r.child);
  if (same) return named(r.child, same);
  const ways = f.ways;
  const parts = kit.bareParts(d, ways, o.howFar);
  const branch = ways?.way === "push-to-main" ? ways.main : (f.pr?.headRefName ?? "");
  const ctx = { issue: o.issue, projectDir: d.projectDir, mainDir: r.dir, worktree: r.dir, branch, pr: f.pr?.number, head: f.pr?.headRefOid ? f.pr.headRefOid.toLowerCase() : undefined, mainPr: f.promotion?.number, treeHead: f.mainCommit ?? undefined, child: r.child, ways, howFar: o.howFar, review: o.state.review, progress: o.progress }; // prettier-ignore
  /** @param {BlockedRecord | undefined} prior @returns {Promise<RunEnd>} */
  const run = async (prior) => {
    const [end, exit, note] = await kit.landed(d, await kit.bareRun(d, parts, ctx), ways, o.howFar);
    return { end, exit, note, prior, rejected: "" };
  };
  return { repo: r.child, head, run };
}

/** Every run of the call: the trees' chains, then each repo that takes part with no tree; or the
 * refusal that stops the call. A failed read of any repo (each line names its repo) refuses before
 * anything runs, trees or not (`lost`: the locator's reason when no tree was found). `skipped`
 * (#265): the repos with no work for the issue and no tree, which nothing runs in.
 * @param {RepoTree[]} trees @param {RunOpts} o @param {Deps} d @param {Kit} kit
 * @param {string} lost @returns {string | { items: Item[], skipped: string[] }} */
function plan(trees, o, d, kit, lost) {
  const items = planTrees(trees, o, d, kit);
  if (typeof items === "string") return items;
  const { list, errors } = readRepos(d, o.issue);
  const refuse = (/** @type {string} */ more) => `publish refused: the work of ${issueLabel(o.issue)} cannot be found: ${lost}${more}. ${NOTHING_RUN}`; // prettier-ignore
  if (!trees.length && errors.length) return refuse(`; ${errors.join("; ")}`);
  if (errors.length) return `publish refused: the repos of ${issueLabel(o.issue)} cannot all be read: ${errors.join("; ")}. ${NOTHING_RUN}`; // prettier-ignore
  const have = new Set(trees.map((t) => t.repo));
  for (const r of list.filter((x) => x.takesPart && !have.has(x.child))) {
    const bare = planBare(r, o, d, kit);
    if (typeof bare === "string") return bare;
    items.push(bare);
  }
  const skipped = list.filter((r) => !r.takesPart && !have.has(r.child)).map((r) => r.child);
  return items.length ? { items, skipped } : refuse("");
}

/** The result with each step named for `repo`. @param {ChainResult} res @param {string | undefined} repo
 * @returns {ChainResult} */
const namedSteps = (res, repo) => ({ ...res, steps: res.steps.map((s) => ({ ...s, name: named(repo, s.name) })) }); // prettier-ignore

/** Run every repo in order; the first failure stops the call (its `settle`, named); after all went
 * through, ONE board move: Waiting for the proof only when every repo's exit is it.
 * @param {RepoTree[]} trees the located trees (none: every tree is gone) @param {RunOpts} o
 * @param {Deps} d @param {Kit} kit @param {string} [lost] why no tree was found @returns {Promise<string>} */
export async function publishRepos(trees, o, d, kit, lost = "") {
  const planned = plan(trees, o, d, kit, lost);
  if (typeof planned === "string") return planned;
  const { items, skipped } = planned;
  kit.retry();
  let prior = o.again ? undefined : o.state.blocked;
  /** @type {ChainResult["steps"]} */ const steps = [];
  /** @type {string[]} */ const exits = [];
  /** @type {string[]} */ const notes = [];
  /** @type {string[]} */ const rejected = [];
  /** @type {ChainResult | undefined} */ let last;
  for (const item of items) {
    const r = await item.run(prior);
    prior = r.prior;
    const end = namedSteps(r.end, item.repo);
    steps.push(...end.steps);
    if (end.failed) {
      const out = kit.settle(d, o.issue, item.head, { ...end, steps }, r.exit, prior, r.note, item.repo); // prettier-ignore
      return named(item.repo, r.rejected ? `${out}\n${r.rejected}` : out);
    }
    exits.push(r.exit);
    if (r.note && !notes.includes(r.note)) notes.push(r.note);
    if (r.rejected) rejected.push(named(item.repo, r.rejected));
    last = end;
  }
  const exit = exits.every((e) => e === "waiting-proof") ? "waiting-proof" : "ready-not-published";
  const lastItem = /** @type {Item} */ (items.at(-1));
  const res = { .../** @type {ChainResult} */ (last), steps };
  const skip = skipped.length ? ` Skipped (no work of ${issueLabel(o.issue)}): ${skipped.join(", ")}.` : ""; // prettier-ignore
  const said = ` Repos: ${items.map((t) => t.repo).join(", ")}.${skip}${notes.join("")}`;
  const out = kit.settle(d, o.issue, lastItem.head, res, exit, prior, said, lastItem.repo);
  return [out, ...rejected].join("\n");
}
