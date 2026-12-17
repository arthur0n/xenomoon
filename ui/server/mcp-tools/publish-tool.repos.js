// The publish tool at a workspace of 2+ repos (#198): the single-tree chain once per repo, in
// manifest order, each with its own ctx (`child`), way of working and blocked/review state. The first
// repo whose chain fails stops the call; the board moves once, after every repo's chain went through.
// Every step line and the answer name the repo.

/** @typedef {import("./publish-tool.js").Deps} Deps */
/** @typedef {import("../cli/issue-tree.js").RepoTree} RepoTree */
/** @typedef {import("../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../lib/types.js").BlockedRecord} BlockedRecord */
/** @typedef {import("../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("../features/tasks/publish-chain.js").ChainResult} ChainResult */
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../cli/how-far.js").HowFar} HowFar */
/** @typedef {{ issue: string, state: FlowState, again: boolean, howFar: HowFar,
 *   progress?: import("./publish-progress.js").Progress }} RunOpts */
/** What publish-tool.js hands over (no import back, so no cycle).
 * @typedef {{
 *   unchanged: (state: FlowState, head: string, retry: boolean, repo?: string) => string | null,
 *   partsOf: (d: Deps, issue: string, ways: WaysOfWorking | null, howFar: HowFar) => ChainPart[] | string,
 *   retry: () => void,
 *   runTree: (d: Deps, o: RunOpts, tree: RepoTree, parts: ChainPart[], ways: WaysOfWorking | null, prior: BlockedRecord | undefined) => Promise<{ end: ChainResult, exit: string, note: string, prior: BlockedRecord | undefined, rejected: string }>,
 *   settle: (d: Deps, issue: string, head: string, res: ChainResult, exit: string, prior: BlockedRecord | undefined, note?: string, repo?: string) => string,
 * }} Kit */

/** `text` said of `repo`: the one way a line names its repo. @param {string | undefined} repo
 * @param {string} text */
export const named = (repo, text) => (repo ? `${repo} · ${text}` : text);

/** A repo's way of working: its own block, else the workspace parent's (as `branchDoctrine`).
 * @param {Deps} d @param {RepoTree} tree @returns {WaysOfWorking | null} */
const waysOf = (d, tree) => d.readWays(tree.main) ?? d.readWays(d.projectDir);

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** Each repo's way and parts, or the refusal (named) that stops the call before anything runs:
 * a refusal that stands unchanged on that repo's head, an unreadable way, no step allowed.
 * @param {RepoTree[]} trees @param {RunOpts} o @param {Deps} d @param {Kit} kit
 * @returns {string | { tree: RepoTree, ways: WaysOfWorking | null, parts: ChainPart[] }[]} */
function plan(trees, o, d, kit) {
  const out = [];
  for (const tree of trees) {
    const same = kit.unchanged(o.state, tree.head, o.again, tree.repo);
    if (same) return named(tree.repo, same);
    let ways;
    try {
      ways = waysOf(d, tree);
    } catch (e) {
      return named(tree.repo, `publish refused: the way of working of #${o.issue} cannot be read: ${why(e)}. Nothing was run.`); // prettier-ignore
    }
    const parts = kit.partsOf(d, o.issue, ways, o.howFar);
    if (typeof parts === "string") return named(tree.repo, parts);
    out.push({ tree, ways, parts });
  }
  return out;
}

/** The result with each step named for `repo`. @param {ChainResult} res @param {string | undefined} repo
 * @returns {ChainResult} */
const namedSteps = (res, repo) => ({ ...res, steps: res.steps.map((s) => ({ ...s, name: named(repo, s.name) })) }); // prettier-ignore

/** Run every repo's chain in order; the first failure stops the call (its `settle`, named); after all
 * went through, ONE board move: Waiting for the proof only when every repo's exit is it.
 * @param {RepoTree[]} trees @param {RunOpts} o @param {Deps} d @param {Kit} kit @returns {Promise<string>} */
export async function publishRepos(trees, o, d, kit) {
  const plans = plan(trees, o, d, kit);
  if (typeof plans === "string") return plans;
  kit.retry();
  let prior = o.again ? undefined : o.state.blocked;
  /** @type {ChainResult["steps"]} */ const steps = [];
  /** @type {string[]} */ const exits = [];
  /** @type {string[]} */ const notes = [];
  /** @type {string[]} */ const rejected = [];
  /** @type {ChainResult | undefined} */ let last;
  for (const { tree, ways, parts } of plans) {
    const r = await kit.runTree(d, o, tree, parts, ways, prior);
    prior = r.prior;
    const end = namedSteps(r.end, tree.repo);
    steps.push(...end.steps);
    if (end.failed) {
      const out = kit.settle(d, o.issue, tree.head, { ...end, steps }, r.exit, prior, r.note, tree.repo); // prettier-ignore
      return named(tree.repo, r.rejected ? `${out}\n${r.rejected}` : out);
    }
    exits.push(r.exit);
    if (r.note && !notes.includes(r.note)) notes.push(r.note);
    if (r.rejected) rejected.push(named(tree.repo, r.rejected));
    last = end;
  }
  const exit = exits.every((e) => e === "waiting-proof") ? "waiting-proof" : "ready-not-published";
  const lastTree = /** @type {RepoTree} */ (trees.at(-1));
  const res = { .../** @type {ChainResult} */ (last), steps };
  const said = ` Repos: ${trees.map((t) => t.repo).join(", ")}.${notes.join("")}`;
  const out = kit.settle(d, o.issue, lastTree.head, res, exit, prior, said, lastTree.repo);
  return [out, ...rejected].join("\n");
}
