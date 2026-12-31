// Publish of an adopted issue (#221 slice 2): the flow carries the `adopted` list (the adopt card's
// pick, tasks-store.wait.adopt.js: the pull requests the owner saw), so its work is those of them
// still open, built outside the flow. Each is read from GitHub by its number first, before any
// work-folder lookup (a merged one is reviewed unless a review passed on its commit, #348; a closed
// one dropped); an open citing one not in the
// list is not merged, blocks nothing and is named in the answer. They are handled lowest number first: each read (a fork, a draft or one whose base is no
// longer the way's target is blocked, publish-parts.adopt.js), then its
// review, CI wait and merge in a temporary worktree detached at its head (inDetachedTree), the merge
// pinned to the reviewed commit. No push, no new pull request. Then the parts after the merge (the
// develop → main ones, the deploy check, the cleanup) in the main checkout, and the exit move,
// whose check needs every adopted pull request merged (publish-check.adopted.js).
import { issueLabel } from "../../lib/issue-ref.js";
import { codeFolder } from "../cli/issuekit-lib.js";
import { mainCheckout } from "../cli/issuekit-worktree.js";
import { PART_ORDER, chainFor, runChain } from "../features/tasks/publish-chain.js";
import { adoptedPrs } from "../features/tasks/tasks-store.wait.adopt.js";
import { defaultRun, io } from "./publish-parts.io.js";
import { adoptedHead } from "./publish-parts.adopt.js";
import { inDetachedTree } from "./publish-parts.main.js";
import { keepReview } from "./publish-tool.stopped.js";
import { reviewFirst } from "./publish-tool.merged.js";

/** @typedef {import("./publish-tool.js").Deps} Deps */
/** @typedef {import("../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../lib/types.js").BlockedRecord} BlockedRecord */
/** @typedef {import("../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("../features/tasks/publish-chain.js").ChainResult} ChainResult */
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("../cli/how-far.js").HowFar} HowFar */
/** @typedef {import("../features/tasks/tasks-store.wait.adopt.js").AdoptedPr} AdoptedPr */
/** `adopted`: the flow's list, the pull requests the owner saw on the adopt card.
 * @typedef {{ issue: string, state: FlowState, adopted: readonly number[], again: boolean,
 *   progress?: import("./publish-progress.js").Progress }} AdoptOpts */
/** What publish-tool.js hands over (no import back, so no cycle). `guard`: a part run only outside
 * the pause and the sync hold, its stage named to the progress.
 * @typedef {{
 *   unchanged: (state: FlowState, head: string, retry: boolean) => string | null,
 *   retry: () => void,
 *   guard: (d: Deps, p: ChainPart) => ChainPart,
 *   settle: (d: Deps, issue: string, head: string, res: ChainResult, exit: string, prior: BlockedRecord | undefined, note?: string) => string,
 *   landed: (d: Deps, res: ChainResult, ways: WaysOfWorking | null, howFar: HowFar) => Promise<[ChainResult, string, string]>,
 * }} AdoptKit */

const NOTHING_RUN = "Nothing was run.";
/** The parts run on each adopted pull request, and the parts after the last merge. */
const PER_PR = new Set(["review", "ci-wait", "merge"]);
const AFTER = new Set(PART_ORDER.slice(PART_ORDER.indexOf("merge") + 1));

/** The real readers of an adopted Publish, with `deps` over them (publish-tool.js withDefaults):
 * the adopted pull requests by number and the open ones citing the issue (adoptedPrs over the
 * Publish check's readers), the main checkout, the runner of its gh and git calls.
 * @param {import("./publish-tool.js").PublishDeps} deps */
export const adoptDefaults = (deps) => ({
  readAdopted: deps.readAdopted ?? ((/** @type {string} */ issue, /** @type {string} */ dir, /** @type {readonly number[]} */ adopted) => adoptedPrs(issue, dir, adopted, deps.publishDeps, { citing: true })), // prettier-ignore
  mainOf: deps.mainOf ?? ((/** @type {string} */ dir) => mainCheckout(codeFolder(dir))),
  adoptRun: deps.adoptRun ?? defaultRun,
});

/** @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** The real parts of `names` that are in `set`, guarded. @param {Deps} d @param {AdoptKit} kit
 * @param {import("../features/tasks/publish-chain.js").PartName[]} names @param {Set<string>} set
 * @returns {ChainPart[]} */
const pick = (d, kit, names, set) =>
  names.flatMap((n) => { const p = d.parts[n]; return set.has(n) && p ? [kit.guard(d, p)] : []; }); // prettier-ignore

/** `all` with the run of pull request `n` after it: its steps named with the number, its failure
 * and ctx the result's own. @param {ChainResult} all @param {ChainResult} res @param {number} n
 * @returns {ChainResult} */
const joined = (all, res, n) => ({
  ...res,
  steps: [...all.steps, ...res.steps.map((s) => ({ ...s, name: `${s.name} #${n}` }))],
});

/** `all` stopped at `part` by a refusal that is no part's own (a read, the worktree).
 * @param {ChainResult} all @param {string} part @param {{ blocked: string, text: string }} r
 * @returns {ChainResult} */
const refusedAt = (all, part, r) => ({
  ...all,
  ok: false,
  steps: [...all.steps, { name: part, outcome: "failed" }],
  failed: { part, kind: "blocked", code: r.blocked, text: r.text },
});

/** The reads of an adopted Publish: way, How far, the adopted pull requests by number and the
 * open citing ones, the main checkout. @param {Deps} d @param {string} issue
 * @param {readonly number[]} adopted */
function reads(d, issue, adopted) {
  const ways = d.readWays(d.projectDir);
  const howFar = d.readHowFar(issue, d.projectDir);
  return { ways, howFar, listed: d.readAdopted(issue, d.projectDir, adopted), mainDir: d.mainOf(d.projectDir) }; // prettier-ignore
}

/** The branch and number the parts after the merge read when no pull request ran in this call
 * (each was merged before, or closed): the highest-numbered merged one of the adopted list.
 * @param {AdoptedPr[]} prs @param {string} issue @returns {{ branch: string, pr: number } | string} */
function mergedBefore(prs, issue) {
  const p = prs.filter((q) => q.state === "MERGED" && typeof q.headRefName === "string").at(-1);
  if (p) return { branch: String(p.headRefName), pr: p.number };
  return `publish refused: ${issueLabel(issue)} has no open adopted pull request, and none of them is merged. ${NOTHING_RUN}`; // prettier-ignore
}

/** The sentence naming the open citing pull requests the owner did not see on the adopt card
 * (not in `adopted`): they are not merged and block nothing; "" when there is none.
 * @param {{ number: number }[]} prs @param {readonly number[]} adopted @returns {string} */
function notAdopted(prs, adopted) {
  const out = prs.filter((p) => !adopted.includes(p.number)).map((p) => `#${p.number}`);
  if (!out.length) return "";
  return out.length === 1
    ? `PR ${out[0]} cites the issue and was not on the adopt card; adopt again to include it.`
    : `PRs ${out.join(", ")} cite the issue and were not on the adopt card; adopt again to include them.`; // prettier-ignore
}

/** Publish of an adopted issue (file head): the reads, then the run of the pull requests the owner
 * adopted (mergeAdopted), its answer followed by the sentence on any citing one he did not see.
 * @param {Deps} d @param {AdoptOpts} o @param {AdoptKit} kit @returns {Promise<string>} */
export async function publishAdopted(d, o, kit) {
  let r;
  try {
    r = reads(d, o.issue, o.adopted);
  } catch (e) {
    return `publish refused: the way of working, the How far or the adopted pull requests of ${issueLabel(o.issue)} cannot be read: ${why(e)}. ${NOTHING_RUN}`; // prettier-ignore
  }
  const said = await mergeAdopted(d, o, kit, r);
  const extra = notAdopted(r.listed.citing ?? [], o.adopted);
  return extra ? `${said}\n${extra}` : said;
}

/** One run of an adopted pull request: its chain's result, the head and branch it ran on; or a
 * refusal of no part (`refused`, saved against `head`), or the answer of a refusal that stands
 * unchanged on its head (`same`). @typedef {{ res: ChainResult, head: string, branch: string }
 *   | { refused: { blocked: string, text: string }, head: string } | { same: string }} One */
/** @typedef {Record<string, unknown> & { pr: number }} OneCtx */

/** An open adopted pull request: its read (adoptedHead), then the per-pull-request parts in a
 * worktree detached at its head. @param {import("./publish-parts.io.js").Io} x
 * @param {ChainPart[]} per @param {OneCtx} ctx @param {AdoptedPr} p
 * @param {{ target: string, stands: (head: string) => string | null }} o @returns {Promise<One>} */
async function openOne(x, per, ctx, p, o) {
  const mainDir = String(ctx.mainDir);
  const got = await adoptedHead(x, mainDir, p, o.target);
  if ("blocked" in got) return { refused: got, head: `pr-${p.number}` };
  const same = o.stands(got.head);
  if (same) return { same };
  const at = { ...ctx, branch: got.branch, head: got.head };
  const res = await inDetachedTree(x, mainDir, got.head, "adopt", (dir) => runChain(per, { ...at, worktree: dir }, x.signal)); // prettier-ignore
  if ("refused" in res) return { refused: /** @type {{ blocked: string, text: string }} */ (res.refused), head: got.head }; // prettier-ignore
  return { res, head: got.head, branch: got.branch };
}

/** A merged adopted pull request (#348), never through adoptedHead: the `unchanged` check on its
 * head, its review unless one passed on its merged commit (reviewFirst), then its CI wait and merge
 * in the main checkout, both done there by the merged-at-this-commit rule.
 * @param {Deps} d @param {AdoptKit} kit @param {OneCtx} ctx @param {AdoptedPr} p
 * @param {{ names: string[], rest: ChainPart[], stands: (head: string) => string | null }} o
 * @returns {Promise<One>} */
async function mergedOne(d, kit, ctx, p, o) {
  const head = String(p.headRefOid).toLowerCase();
  const branch = String(p.headRefName);
  const same = o.stands(head);
  if (same) return { same };
  const at = { ...ctx, branch, head, worktree: ctx.mainDir };
  const first = await reviewFirst(d, (q) => kit.guard(d, q), /** @type {import("./publish-parts.io.js").PublishCtx} */ (/** @type {unknown} */ (at)), o.names); // prettier-ignore
  if (first?.failed) return { res: first, head, branch };
  const rest = await runChain(o.rest, { ...at, ...first?.ctx }, d.signal);
  return { res: first ? { ...rest, steps: [...first.steps, ...rest.steps] } : rest, head, branch };
}

/** The adopted pull requests (`o.adopted`, read by number) still open, lowest number first, each
 * checked, reviewed, waited for and merged (a merged one: mergedOne; a closed one dropped); then the
 * parts after the merge and the exit move.
 * @param {Deps} d @param {AdoptOpts} o @param {AdoptKit} kit @param {ReturnType<typeof reads>} r
 * @returns {Promise<string>} */
async function mergeAdopted(d, o, kit, r) {
  const { issue, state, again, progress } = o;
  const { ways, howFar, listed, mainDir } = r;
  const names = chainFor(ways, howFar);
  if (!names.includes("merge"))
    return `publish refused: How far of ${issueLabel(issue)} is "${String(howFar)}", which does not reach the merge of its adopted pull requests. ${NOTHING_RUN}`; // prettier-ignore
  const prior = again ? undefined : state.blocked;
  const base = { issue, projectDir: d.projectDir, mainDir, ways, howFar, progress, adopted: true };
  const per = pick(d, kit, names, PER_PR);
  const x = io(d.adoptRun, d.signal ? { signal: d.signal } : {});
  /** @type {ChainResult} */
  let all = { ok: true, steps: [], failed: null, ctx: {} };
  let head = "unknown";
  /** @type {{ branch: string, pr: number } | undefined} */
  let last;
  kit.retry();
  const stands = (/** @type {string} */ h) => kit.unchanged(state, h, again);
  const rest = per.filter((q) => q.name !== "review");
  /** @param {AdoptedPr} p @param {OneCtx} ctx @returns {Promise<One>} */
  const runOne = (p, ctx) => (p.state === "MERGED" ? mergedOne(d, kit, ctx, p, { names, rest, stands }) : openOne(x, per, ctx, p, { target: listed.target, stands })); // prettier-ignore
  for (const p of listed.prs.filter((q) => q.state !== "CLOSED")) {
    const n = p.number;
    // A kept review (its findings, their rejections) belongs to one pull request: another gets a full review.
    const review = state.review?.pr === n ? state.review : undefined;
    const one = await runOne(p, { ...base, pr: n, review });
    if ("same" in one) return one.same;
    if ("refused" in one) return kit.settle(d, issue, one.head, refusedAt(all, `adopt #${n}`, one.refused), "", prior); // prettier-ignore
    head = one.head;
    all = joined(all, one.res, n);
    // A pass (or the owner's acceptance) on this pull request ends the review kept for it (#164).
    if (review && one.res.ctx.reviewed) keepReview(d, issue, null);
    if (one.res.failed) return kit.settle(d, issue, head, all, "", prior);
    if (p.state !== "MERGED") last = { branch: one.branch, pr: n };
  }
  const at = last ?? mergedBefore(listed.prs, issue);
  if (typeof at === "string") return at;
  const tail = await runChain(
    pick(d, kit, names, AFTER),
    { ...base, worktree: mainDir, ...at },
    d.signal,
  );
  const [end, exit, note] = await kit.landed(d, { ...tail, steps: [...all.steps, ...tail.steps] }, ways, howFar); // prettier-ignore
  return kit.settle(d, issue, head, end, exit, prior, note);
}
