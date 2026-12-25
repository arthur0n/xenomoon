// issuekit branch update <N> --upstream (#236): take the update of the code repo's base repo (the
// address the owner recorded, base-repo.js) into the issue's tree, and STOP before the commit:
// QA and review read the merged tree, then `issuekit commit <N>` commits it as one commit with two
// parents. The update in progress is pinned in the tree's git folder, beside MERGE_HEAD: a run
// again checks the pin against MERGE_HEAD and HEAD and never fetches again, so a base repo that
// moved meanwhile cannot change the update under way. The conflict checks and the library index
// regeneration are the base merge's (issuekit-plumb.resolve.js).
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { PIN_FILE, assertClean, mergeLeft, must, pinPath, regenerated, short } from "./issuekit-plumb.resolve.js"; // prettier-ignore
import { readBaseRepo, runGitSteps, updateMergesSteps } from "./base-repo.js";
import { gitRunIn } from "./issuekit-checkout.js";

/** @typedef {import("./issuekit-plumb.resolve.js").GitRun} GitRun */
/** @typedef {import("./issuekit-plumb.resolve.js").Outcome} Outcome */
/** @typedef {import("./issuekit-plumb.resolve.js").MergeView} MergeView */
/** The pin of a base repo update in progress: the issue, the commit the tree was on when it
 * started (`start`, the first parent), the base repo's address and the commit taken from it
 * (`base`, the second parent). @typedef {{ issue: string, start: string, address: string,
 *   base: string }} UpdatePin */
/** Where the update runs: the tree and its branch, the issue, the code repo (`owner/name`) and the
 * folder whose settings hold `baseRepo` (baseRepoSettingsDir).
 * @typedef {{ tree: string, head: string, num: string, codeRepo: string, settingsDir: string,
 *   g: GitRun }} UpdateCtx */

export { PIN_FILE };

/** The command, as every message names it. @param {string} num */
export const upstreamCommand = (num) => `issuekit branch update ${num} --upstream`;

/** The pin of `tree`, null when there is none. THROWS when it is there but broken.
 * @param {GitRun} g @param {string} tree @returns {UpdatePin | null} */
export function readPin(g, tree) {
  const file = pinPath(g, tree);
  /** @type {string} */ let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  /** @type {unknown} */ let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const p = /** @type {Record<string, unknown>} */ (parsed && typeof parsed === "object" ? parsed : {}); // prettier-ignore
  const keys = ["issue", "start", "address", "base"];
  if (keys.some((k) => typeof p[k] !== "string" || !p[k]))
    throw new Error(`the base repo update pin ${file} is broken; nothing done. Abort the merge (git merge --abort), remove the file, and take the update again.`); // prettier-ignore
  return /** @type {UpdatePin} */ (/** @type {unknown} */ (p));
}

/** Remove the pin of `tree` (after its commit, or a stale one). @param {GitRun} g @param {string} tree */
export const dropPin = (g, tree) => {
  rmSync(pinPath(g, tree), { force: true });
};

/**
 * THE answer to "is a base repo update in progress here?": the pin of the update of issue `num`
 * in `tree`; null when no merge is in progress. THROWS when a merge is in progress that is not
 * that update: no pin, another issue's pin, or MERGE_HEAD or HEAD not the pinned commits.
 * @param {GitRun} g @param {string} tree @param {string} num @returns {UpdatePin | null} */
export function updateInProgress(g, tree, num) {
  const merging = g(["rev-parse", "-q", "--verify", "MERGE_HEAD"]);
  if (merging.status !== 0) return null;
  const pin = readPin(g, tree);
  const mergeHead = merging.out.trim();
  const head = g(["rev-parse", "HEAD"]).out.trim();
  const why = !pin
    ? "no base repo update was started here"
    : pin.issue !== num
      ? `it is the base repo update of #${pin.issue}`
      : pin.base !== mergeHead
        ? `it merges ${short(mergeHead)}, not the pinned base commit ${short(pin.base)}`
        : pin.start !== head
          ? `HEAD is ${short(head)}, not the pinned start ${short(pin.start)}`
          : "";
  if (why)
    throw new Error(`a merge is in progress in ${tree} that is not issue #${num}'s base repo update (${why}); nothing done. Finish it with the command that started it, or abort it (git merge --abort).`); // prettier-ignore
  return pin;
}

/** The base repo's address for the code repo; THROWS when none is recorded.
 * @param {UpdateCtx} u @returns {string} */
function baseAddress(u) {
  const base = readBaseRepo(u.settingsDir, u.codeRepo);
  if (base.state === "set") return base.address;
  if (base.state === "none")
    throw new Error(`${u.codeRepo} has no base repo: the owner answered "No base repo"; nothing merged.`); // prettier-ignore
  throw new Error(`no base repo is recorded for ${u.codeRepo}: the owner must be asked with the base-repo question (it records the answer), then run \`${upstreamCommand(u.num)}\` again. Nothing merged.`); // prettier-ignore
}

/** No merge in progress: fetch the base repo's newest commit (its HEAD branch) once, merge it
 * without committing and pin it. Up to date: the outcome that says so, nothing merged.
 * @param {UpdateCtx} u @param {MergeView} view @returns {UpdatePin | Outcome} */
function startUpdate(u, view) {
  const address = baseAddress(u);
  dropPin(u.g, u.tree);
  assertClean(view);
  must(view, ["fetch", "--no-tags", address, "HEAD"], `git fetch ${address}`);
  const base = must(view, ["rev-parse", "FETCH_HEAD^{commit}"], "git rev-parse FETCH_HEAD");
  if (u.g(["merge-base", "--is-ancestor", base, "HEAD"]).status === 0)
    return { code: 0, lines: [`up to date: ${u.head} already contains ${address} (${short(base)}); nothing merged, nothing committed.`] }; // prettier-ignore
  const start = must(view, ["rev-parse", "HEAD"], "git rev-parse HEAD");
  const m = u.g(["merge", "--no-commit", "--no-ff", base]);
  if (u.g(["rev-parse", "-q", "--verify", "MERGE_HEAD"]).status !== 0)
    throw new Error(`git merge of ${address} (${short(base)}) failed in ${u.tree}: ${m.err || m.out}`); // prettier-ignore
  /** @type {UpdatePin} */
  const pin = { issue: u.num, start, address, base };
  writeFileSync(pinPath(u.g, u.tree), `${JSON.stringify(pin, null, 2)}\n`);
  return pin;
}

/**
 * For `issuekit commit <num>` in `tree`: the pin of issue `num`'s base repo update in progress,
 * null when no merge is in progress. THROWS when another merge is in progress (updateInProgress)
 * or when conflicts, conflict markers or foreign changes are left (mergeLeft): nothing committed.
 * @param {string} tree @param {string} num @returns {UpdatePin | null} */
export function updateToCommit(tree, num) {
  const g = gitRunIn(tree);
  const pin = updateInProgress(g, tree, num);
  if (!pin) return null;
  const head = g(["branch", "--show-current"]).out.trim() || "HEAD";
  const left = mergeLeft({ tree, head, target: `${pin.address} (${short(pin.base)})`, again: `issuekit commit ${num}`, g }, []); // prettier-ignore
  if (left) throw new Error(`the base repo update cannot be committed yet:\n${left.lines.join("\n")}`); // prettier-ignore
  return pin;
}

/** After `issuekit commit` made the update's commit: it must have exactly two parents, the pinned
 * start and the pinned base commit; then the pin goes. THROWS naming the parents when not.
 * @param {string} tree @param {UpdatePin} pin */
export function updateCommitted(tree, pin) {
  const g = gitRunIn(tree);
  const parents = g(["rev-list", "--parents", "-n", "1", "HEAD"]).out.trim().split(" ").slice(1);
  if (parents.length !== 2 || parents[0] !== pin.start || parents[1] !== pin.base)
    throw new Error(`the commit of the base repo update in ${tree} has the parents ${parents.map(short).join(", ") || "none"}, not ${short(pin.start)} and ${short(pin.base)}; labels NOT changed.`); // prettier-ignore
  dropPin(g, tree);
}

/** The listed lines of git's answer, indented; "  none" when it lists nothing. @param {string} out */
const listed = (out) => {
  const lines = out ? out.split("\n") : [];
  return lines.length ? lines.map((l) => `  ${l}`) : ["  none"];
};

/**
 * What review reads of the update in progress, our side only, from the pinned parents (QA reads
 * the whole merged tree): (1) the merge diff, the staged merge against git's own merge of `start`
 * and `base` (`git merge-tree --write-tree`, conflicts left as markers): our conflict resolutions
 * and our edits, never what the base repo brings cleanly; (2) the files both sides changed since
 * their merge base; (3) our commits: reachable from `start`, not from `base` nor from an earlier
 * update merge; (4) the remerge diff of each ordinary merge among them (an edit a merge makes of
 * its own is reviewed too). All read from local objects: nothing is fetched. THROWS when git cannot read them.
 * @param {MergeView} view @param {UpdatePin} pin @returns {string[]} */
export function updateReviewLines(view, { start, base }) {
  const own = view.g(["merge-tree", "--write-tree", "--no-messages", start, base]);
  const tree = own.out.split("\n")[0]?.trim() ?? "";
  if ((own.status !== 0 && own.status !== 1) || !/^[0-9a-f]{40,64}$/.test(tree))
    throw new Error(`git merge-tree of ${short(start)} and ${short(base)} failed in ${view.tree}: ${own.err || own.out}`); // prettier-ignore
  const diff = must(view, ["diff", "--cached", "--no-color", "--no-ext-diff", tree, "--"], "git diff of the merge"); // prettier-ignore
  const mb = must(view, ["merge-base", start, base], "git merge-base");
  const sideFiles = (/** @type {string} */ side) => must(view, ["diff", "--name-only", mb, side, "--"], "git diff --name-only").split("\n").filter(Boolean); // prettier-ignore
  const ours = new Set(sideFiles(start));
  const both = sideFiles(base).filter((f) => ours.has(f));
  const earlier = runGitSteps(updateMergesSteps(view.tree, [start]), view.g).map((m) => `^${m.sha}`); // prettier-ignore
  const revs = [start, `^${base}`, ...earlier];
  const commits = must(view, ["log", "--no-merges", "--format=%h %s", ...revs, "--"], "git log of our commits"); // prettier-ignore
  // An ordinary merge of ours may carry an edit of its own: its remerge diff shows it.
  const merges = must(view, ["log", "--merges", "--remerge-diff", "-p", "--no-color", "--no-ext-diff", "--format=%h %s", ...revs, "--"], "git log of our merges"); // prettier-ignore
  return [
    "review, our side only (QA reads the whole merged tree):",
    `merge diff, what we changed in git's own merge (git diff --cached ${tree}):`,
    ...listed(diff),
    `files both sides changed since ${short(mb)}:`,
    ...listed(both.join("\n")),
    `our commits, not the base repo's (git log --no-merges ${short(start)} ^${short(base)}):`,
    ...listed(commits),
    `our merges, what each changed beyond git's own merge (git log --merges --remerge-diff ${short(start)} ^${short(base)}):`, // prettier-ignore
    ...listed(merges),
  ];
}

/**
 * Take the base repo update into `u.tree`, or check the one in progress, and stop before the
 * commit. Exit 1 while conflicts, conflict markers or foreign changes are left; 0 when it waits
 * for QA, review and `issuekit commit`, with what review reads (updateReviewLines). THROWS a
 * refusal (no base repo, a dirty tree, another merge in progress).
 * @param {UpdateCtx} u @returns {Outcome} */
export function takeUpdate(u) {
  /** @type {MergeView} */
  const view = { tree: u.tree, head: u.head, target: "the base repo", again: upstreamCommand(u.num), g: u.g }; // prettier-ignore
  const pin = updateInProgress(u.g, u.tree, u.num) ?? startUpdate(u, view);
  if ("code" in pin) return pin;
  view.target = `${pin.address} (${short(pin.base)})`;
  const pre = regenerated(view);
  return (
    mergeLeft(view, pre) ?? {
      code: 0,
      lines: [
        ...pre,
        `update ✓ ${view.target} merged into ${u.head} in ${u.tree}; NOT committed.`,
        `next: QA and review on the merged tree, then \`issuekit commit ${u.num} -m "…"\` commits it as one commit.`, // prettier-ignore
        ...updateReviewLines(view, pin),
      ],
    }
  );
}
