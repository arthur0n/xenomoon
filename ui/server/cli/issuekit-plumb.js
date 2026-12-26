// issuekit — branch and PR plumbing. The convention lives in the TOOL: agents pass an issue or
// PR number and never assemble raw `gh`/`git` themselves, so the branch naming, the base
// resolution, the squash-safe containment check and the green-gate all stay deterministic.

import { cfgOf, issueKeyOf, parseObject, plumbMark, resolveCodeRepo, maybeSwitchUser, slugify, str, verbRepos } from "./issuekit-lib.js"; // prettier-ignore
import { run, gh, ghNode, assertMayWriteRemote } from "./issuekit-remote.js";
import { branchDoctrine, waysFolder, citedIssues, enterCodeFolder, stopWays } from "./issuekit-push.js"; // prettier-ignore
import { issueKeysIn, renderIssueRef } from "../../lib/github-context.js";
import { issueArg, issueLabel, parseIssueRef } from "../../lib/issue-ref.js";
import { issueAt } from "./issuekit-issue-ref.js";
import { readHowFar, howFarStop } from "./how-far.js";
import { decideMerge } from "../../lib/merge-decision.js";
import { branchIsForIssue as branchForKey, issueNamePart } from "../../lib/branch-issue.js";
import { frameworkRepo } from "../../lib/framework-remote.js";
import { FRAMEWORK_DIR } from "./issuekit-framework.js";
import { cmdPrResolve, resolveCommand } from "./issuekit-plumb.resolve.js";
import { cmdBranchUpdate } from "./issuekit-plumb.branch-update.js";
import { assertRemoteIs, promoteCommits } from "./issuekit-plumb.promote.js";
import { landedStops, prLandedCommit, prMergePlan, realMergeStops, refuseLanded } from "./issuekit-plumb.real-merge.js"; // prettier-ignore
import { heldTestsCheck } from "./held-tests.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {import("./issuekit-lib.js").GhNode} GhNode */
/** @typedef {import("./issuekit-push.js").Doctrine} Ways */
/** @typedef {import("./issuekit-push.js").VerbRepos} VerbRepos */

// Branch names come only from the project's `waysOfWorking` block in `.xenomoon/settings.json`
// (#124); `.issuekit.json` `base` and `prodBranch` are ignored.
/** The refusal when no way of working is recorded, naming the folder looked in (`waysFolder`).
 * @param {string} [where] @returns {string} */
export function noWay(where = waysFolder(process.cwd())) {
  return (
    `no way of working recorded for ${where}: \`.xenomoon/settings.json\` has no valid \`waysOfWorking\` block. ` +
    "Answer the setup questions first (how a change reaches `main`: a push to `main`, a pull " +
    "request into `main`, or a pull request into `develop` then `main`; and what happens after `main`)"
  );
}

/** The way of working of the folder issuekit runs in (`branchDoctrine` of the cwd, which each verb
 * entry has already moved into its code folder: `enterCodeFolder`). */
export function waysHere() {
  return branchDoctrine(process.cwd());
}

/**
 * The branch work starts from and pull requests go into: `--base`, else `develop` under
 * `pr-into-develop`, else `main`. No block and no `--base` → throws, naming the setup questions.
 * @param {Flags} flags @param {Ways} ways @returns {string} */
export function prTarget(flags, ways) {
  if (flags.base) return String(flags.base);
  if (!ways) throw new Error(`${noWay()}, or pass --base <branch>.`);
  return ways.dev;
}

/**
 * `promote` merges `develop` into `main`, so it exists only under `pr-into-develop`; any other
 * way, or no block, throws. `--from`/`--to` still override the two names.
 * @param {Flags} flags @param {Ways} ways @returns {{ from: string, to: string }} */
export function promoteLane(flags, ways) {
  if (!ways) throw new Error(`promote: ${noWay()}.`);
  if (ways.model !== "pr-into-develop")
    throw new Error(
      `promote merges \`develop\` into \`main\` and is used only when changes go through a pull ` +
        `request into \`develop\`; this project's \`waysOfWorking\` is \`${ways.model}\`, where ` +
        `changes reach \`${ways.prod}\` without it.`,
    );
  const from = str(flags.from) ?? ways.dev;
  const to = str(flags.to) ?? ways.prod;
  if (from === to) throw new Error(`promote: from and to are both \`${from}\``);
  return { from, to };
}

/** The issue's work branch name, the one convention: `<prefix>/<N>-<slug of the title>`, for a
 * repo key `x#N` (#265: given, or this run's `issueKeyOf`) `<prefix>/x-N-<slug>`; the prefix only
 * from the project's setting (`.issuekit.json` `branchPrefix`, given or read from the cwd), else
 * `fix`. No flag sets it (#197).
 * @param {string | number} num @param {string} title @param {string} [prefix] @returns {string} */
export function issueBranchName(num, title, prefix) {
  return `${prefix ?? cfgOf().branchPrefix ?? "fix"}/${issueNamePart(issueKeyOf(num))}-${slugify(title)}`; // prettier-ignore
}

/** `--prefix` is gone from every verb (#197): refuse it before anything runs. @param {Flags} flags */
export function refusePrefix(flags) {
  if (flags.prefix !== undefined)
    throw new Error("--prefix is gone: an issue branch is <prefix>/<N>-<title words>, the prefix only from .issuekit.json branchPrefix; nothing done"); // prettier-ignore
}

/** Is `branch` named for issue `issue` by that one convention? The rule lives in ui/lib (the package
 * gate of #179 reads it too); here the issue is this run's key (`issueKeyOf`, #265).
 * @param {string} branch @param {string | number | boolean | undefined} issue @returns {boolean} */
export const branchIsForIssue = (branch, issue) =>
  branchForKey(branch, typeof issue === "boolean" || issue === undefined ? issue : issueKeyOf(issue)); // prettier-ignore

/** push-check may set the upstream: `--set-upstream` (a brief named remote+branch), or `--issue <N>`
 * and the branch is named for issue N. @param {string} branch @param {Flags} flags */
export const mayLinkUpstream = (branch, flags) =>
  flags["set-upstream"] === true || branchIsForIssue(branch, flags.issue);

// branch <#>: create the issue's work branch SERVER-SIDE from base (no local checkout
// touched); agents fetch it when they start work.
/** @param {string | number} num @param {Flags} flags */
export function cmdBranchNew(num, flags) {
  assertMayWriteRemote(`issuekit branch ${num}`);
  const { code: repo, issues } = verbRepos(flags);
  const issue = ghNode(["issue", "view", String(num), "-R", issues, "--json", "title"]);
  const name = issueBranchName(num, issue.title ?? "");
  const base = prTarget(flags, waysHere());
  const sha = gh(["api", `repos/${repo}/git/ref/heads/${base}`, "-q", ".object.sha"]).out;
  const r = gh(
    ["api", `repos/${repo}/git/refs`, "-f", `ref=refs/heads/${name}`, "-f", `sha=${sha}`],
    { allowFail: true },
  );
  if (r.status !== 0) {
    if (/already exists/i.test(r.err + r.out)) console.log(`branch exists: ${name} (base ${base})`);
    else throw new Error(r.err || r.out);
  } else {
    plumbMark("branch-new");
    console.log(`branch ✓ ${name}  (from ${base} @ ${sha.slice(0, 7)}, server-side)`);
  }
  console.log(`work on it: git fetch origin && git switch ${name}`);
  console.log(
    `note: this branch is EMPTY (base's tip) — for STARTING work. Commits that already exist ` +
      `locally are published by the publish tool (mcp__ui__publish) in a project session, or by ` +
      `senior-analyst + push-method in a plain terminal session, not by this verb.`,
  );
}

// branch sync <name>: safely move a STALE LOCAL branch to origin's head. Never needs
// reset --hard: refuses when the branch is checked out; branch -f touches no files.
/** @param {string} name @param {Flags} flags */
export function cmdBranchSync(name, flags) {
  const repo = resolveCodeRepo(flags);
  if (!name) throw new Error("branch sync needs a branch name");
  const current = run("git", ["branch", "--show-current"], { allowFail: true }).out;
  if (current === name)
    throw new Error(
      `"${name}" is checked out — switch away first (git switch <other>), then re-run; or the human syncs their own checkout.`,
    );
  run("git", ["fetch", "origin", name]);
  const has = run("git", ["rev-parse", "--verify", "--quiet", name], { allowFail: true });
  if (has.status !== 0) run("git", ["branch", "--track", name, `origin/${name}`]);
  else run("git", ["branch", "-f", name, `origin/${name}`]);
  const sha = run("git", ["rev-parse", "--short", name]).out;
  plumbMark("branch-sync");
  console.log(
    `synced ✓ ${name} → origin/${name} (${sha}); old position stays in the reflog. repo=${repo}`,
  );
}

// pr <#>: open the PR for the issue's work branch → base. "Refs #N" body — NEVER a
// Closes/Fixes keyword, so nothing auto-closes on merge before deploy is verified. With issues in
// another repo the PR cites `(issue N)`: no `#`, so GitHub links and closes nothing in the code repo
// (`#N` means the PR's own repo; a keyword before `owner/repo#N` closes across repos — GitHub docs,
// "Linking a pull request to an issue").
/** @param {string | number} num @param {Flags} flags */
export function cmdPrNew(num, flags) {
  const { code: repo, issues, form } = verbRepos(flags);
  const issue = ghNode(["issue", "view", String(num), "-R", issues, "--json", "title"]);
  const ways = waysHere();
  const base = prTarget(flags, ways);
  const head = str(flags.head) ?? issueBranchName(num, issue.title ?? "");
  // The contract (#151): opening the pull request is move "pr" ("pr-main" for the develop → main
  // pull request, prMove), refused below its point before the compare and the create. The body is
  // read the way a merge reads it (readContracts); no "How far" line is a FLAG, an unreadable body a STOP.
  const contract = { move: prMove(base, ways), issues: readContracts(issues, [String(num)]) };
  refuseOnStops(contractStops({ ...contract, main: ways?.prod, ways: stopWays(ways) }), "no pull request opened"); // prettier-ignore
  // The PR needs a PUBLISHED branch with commits. Opening one against a missing or empty head
  // fails late or PRs nothing (live bite 2026-08-21: a stray empty remote branch and no PR) —
  // and the fix is never this command creating branches, it is publishing the local work first
  // (the publish tool in a project session, push-method in a terminal). Refuse EARLY with the route.
  const cmp = gh(["api", `repos/${repo}/compare/${base}...${head}`, "-q", ".ahead_by"], {
    allowFail: true,
  });
  if (cmp.status !== 0)
    throw new Error(
      `branch "${head}" is not on origin — publish the local work first (in a project session ` +
        `the publish tool, mcp__ui__publish; in a plain terminal session senior-analyst running ` +
        `push-method), then re-run \`issuekit pr ${num}\`.`,
    );
  if (cmp.out.trim() === "0")
    throw new Error(
      `branch "${head}" is on origin but has NO commits ahead of ${base} — the local work was ` +
        `never published. Publish it (in a project session the publish tool, mcp__ui__publish; in ` +
        `a plain terminal session senior-analyst + push-method), then re-run \`issuekit pr ${num}\`.`,
    );
  const { title, refs } = prCite(num, form);
  const r = gh([
    "pr",
    "create",
    "-R",
    repo,
    "--base",
    base,
    "--head",
    head,
    "--title",
    `${issue.title} ${title}`,
    "--body",
    `Refs ${refs} — deploy-gated; do not auto-close the issue on merge.`,
  ]);
  plumbMark("pr-new");
  console.log(r.out);
}

/** How `issuekit pr` cites issue `num`, read back by `prCitedIssues`: `title` after the pull
 * request's title, `refs` in its `Refs` line. `hash`: `(#N)` and `#N`; `words`: `(issue N)` in
 * both; this run's repo key (`issueKeyOf`, #265) `(x#N)` and, in `hash`, `x#N`. Pure but for the key.
 * @param {string | number} num @param {VerbRepos["form"]} form @returns {{ title: string, refs: string }} */
export function prCite(num, form) {
  const key = issueKeyOf(num);
  const keyed = key !== String(num);
  const title = form === "words" || keyed ? renderIssueRef(key, form) : `(#${num})`;
  return { title, refs: form === "words" ? title : keyed ? key : `#${num}` };
}

/** The issue as a line names it: `#N` (`x#N` for a repo key) in the `hash` form, `(issue N)` in
 * `words` (a repo key `(x#N)`). @param {string | number} n @param {VerbRepos["form"]} [form] */
export const issueName = (n, form = "hash") =>
  form === "words" ? renderIssueRef(n, form) : issueLabel(n);

/** The move opening a pull request into `base` is: "pr-main" when it targets main under
 * pr-into-develop (the promotion PR, point "pull request to main opened"), else "pr".
 * @param {string} base @param {Ways} ways @returns {"pr" | "pr-main"} */
export function prMove(base, ways) {
  return ways?.model === "pr-into-develop" && base === ways.prod ? "pr-main" : "pr";
}

// pr update <PR#>: merge base into the PR branch SERVER-SIDE — re-fires checks,
// touches nothing local. THE command for stale PR branches; no reasoning needed.
/** @param {string | number} num @param {Flags} flags */
export function cmdPrUpdate(num, flags) {
  const repo = resolveCodeRepo(flags);
  if (!num) throw new Error("pr update needs a PR number");
  const args = ["pr", "update-branch", String(num), "-R", repo];
  if (flags.rebase) args.push("--rebase");
  gh(args);
  plumbMark("pr-update");
  console.log(`updated ✓ PR #${num} — base merged in server-side; checks re-fire on the new head.`);
}

// pr merge <PR#>: merge per the configured method (default squash) and DELETE the
// head branch AT merge — a temporary branch never outlives its merge.
// --when-green: deterministic gate first — OPEN + no conflicts + every check
// SUCCESS/NEUTRAL/SKIPPED, else exit 1 listing exactly what blocks. One call replaces
// the "merge PR N when checks pass" agent dispatch (and its retry re-dispatches).
/**
 * The merge gate's FACTS, split by what owns them: `checks` are the rollup's own non-green
 * contexts, `state`/`mergeable` are the PR's. `headSha` is the commit the rollup BELONGS to —
 * `gh` resolves `statusCheckRollup` from the PR's head commit, so `headRefOid` from the SAME
 * call is that rollup's SHA (no extra request; verified against a real pull request,
 * 2026-11-24). A caller that must know whether a red is bound to already-published code
 * (push-check) cannot answer it from the blocker strings alone.
 * @param {string} repo @param {string | number} num
 * `base` is the pull request's base branch (`baseRefName`).
 * @returns {{ blockers: string[], checks: string[], conflicting: boolean, headSha: string, base: string }} */
export function prGateFacts(repo, num) {
  const pr = ghNode([
    "pr",
    "view",
    String(num),
    "-R",
    repo,
    "--json",
    "state,mergeable,mergeStateStatus,statusCheckRollup,headRefOid,baseRefName",
  ]);
  /** @type {string[]} */ const checks = [];
  for (const c of pr.statusCheckRollup ?? []) {
    const name = c.name ?? c.context ?? "check";
    const verdict = (c.conclusion ?? c.state ?? c.status ?? "").toUpperCase();
    if (!["SUCCESS", "NEUTRAL", "SKIPPED"].includes(verdict))
      checks.push(`${name}: ${verdict || "PENDING"}`);
  }
  const blockers = [];
  if (pr.state !== "OPEN") blockers.push(`state=${pr.state} (not OPEN)`);
  const conflicting = pr.mergeable === "CONFLICTING";
  if (conflicting) blockers.push(conflictBlocker(num));
  blockers.push(...checks);
  return {
    blockers,
    checks,
    conflicting,
    headSha: pr.headRefOid ?? "",
    base: pr.baseRefName ?? "",
  };
}

/** How a conflicting pull request starts its blocker; the publish tool reads it (#201). */
export const CONFLICT_MARK = "mergeable=CONFLICTING";

/** The blocker of a conflicting pull request, naming the way out (#172): the local merge of the
 * base by `pr update --resolve`. @param {string | number} num */
export const conflictBlocker = (num) =>
  `${CONFLICT_MARK} (needs conflict resolution: \`${resolveCommand(String(num))}\`)`;

/** What push-check writes after a conflict blocker it stops on (issuekit-push.js `judgeChecks`). */
export const CONFLICT_STOP_TAIL = " — the developer resolves it in a worktree; not the push lane";

/** @param {string} s */
const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A whole conflict blocker line of a verb's stderr, the PR number captured (built on use:
 * resolveCommand comes through an import cycle): `pr merge
 * --when-green` prints "  <blocker>", push-check "  • <blocker> on PR #<n><CONFLICT_STOP_TAIL>". */
const conflictLine = () => {
  const [head = "", tail = ""] = conflictBlocker("\0").split("\0").map(reEscape);
  const merge = `${head}(\\d+)${tail}`;
  const push = `• ${head}(\\d+)${tail} on PR #\\2${reEscape(CONFLICT_STOP_TAIL)}`;
  return new RegExp(`^[ \\t]*(?:${merge}|${push})$`, "m");
};

/** The pull request number of a conflict BLOCKER in a verb's stderr, else null. A blocker is a
 * whole stderr line as conflictLine reads it, start to end: a line with anything else before or
 * after (a failing check of the same name with ": FAILURE" appended) is none, nor is the same mark
 * in a FLAG or receipt line (stdout). @param {string} stderr @returns {string | null} */
export function conflictBlockerPr(stderr) {
  const m = conflictLine().exec(stderr);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

/** Every reason PR `num` is not mergeable, in one list. @param {string} repo @param {string | number} num */
export function prGreenGate(repo, num) {
  return prGateFacts(repo, num).blockers;
}

/**
 * The contract decision for a merge or a promote, from facts already read: each cited issue's
 * "How far" line against the move. Pure, so a test drives it without `gh`.
 * @param {{ move: import("./how-far.js").HowFarMove,
 *   issues: { num: string | number, readable: boolean, howFar: import("./how-far.js").HowFar }[],
 *   what?: string, main?: string, ways?: import("../../lib/ways-of-working.js").WaysOfWorking | null }} input `what` names the change in the no-issue flag (default
 *   "the change"); `main` is the project's main branch, named in a deploy stop; `ways` is the
 *   project's way of working (`stopWays`), which draws the route each move is judged on (#151);
 *   absent → the full stop list
 * @returns {{ stops: string[], flags: string[] }} */
export function contractStops({ move, issues, what = "the change", main, ways = null }) {
  /** @type {string[]} */ const stops = [];
  /** @type {string[]} */ const flags = [];
  if (!issues.length) flags.push(`${what} cites no issue — nothing to check against a contract`);
  for (const i of issues) {
    const ref = issueLabel(i.num);
    if (!i.readable) stops.push(`could not read ${ref}, so the contract cannot be checked`);
    // An issue's pipeline state is not read here: only its "How far" line gates the move.
    else if (i.howFar === "none")
      flags.push(`${ref} has no "How far" line — not checked against a contract`);
    else {
      const stop = howFarStop(i.howFar, move, ref, main, ways);
      if (stop) stops.push(stop);
    }
  }
  return { stops, flags };
}

/** Each issue's "How far" line, read from its body: a number at `repo`, a repo key (`x#N`, #265)
 * at its home (`issueAt`; none → unreadable). @param {string} repo @param {string[]} nums */
function readContracts(repo, nums) {
  return nums.map((num) => {
    const { at, n } = issueAt(repo, num);
    const r = at ? gh(["issue", "view", n, "-R", at, "--json", "body"], { allowFail: true }) : null;
    const node = r?.status === 0 ? parseObject(r.out) : null;
    return node
      ? { num, readable: true, howFar: readHowFar(node.body) }
      : { num, readable: false, howFar: /** @type {const} */ ("none") };
  });
}

/** Print the flags; on any stop print the refusal on stderr and exit 1 — before any write call.
 * @param {{ stops: string[], flags: string[] }} verdict @param {string} [outcome] what did not happen */
function refuseOnStops({ stops, flags }, outcome = "not merged") {
  for (const f of flags) console.log(`FLAG — ${f}`);
  if (!stops.length) return;
  console.error(`STOP ✗ — ${stops.length} blocker(s); ${outcome}:`);
  for (const s of stops) console.error(`  • ${s}`);
  process.exit(1);
}

/** The `Refs` line of a pull request body. The `hash` form is the bare list `Refs #3, #4 and #9`
 * (no parentheses, so not the cite reader's syntax: it stays its own pattern), a repo key written
 * `x#3` (#265); the `words` form is a list of parenthesized cites, `Refs (issue 6), (issue 7)`,
 * `(x#8)`, each read by issueKeysIn. */
const REFS_LIST = {
  hash: /\brefs\b((?:[\s,]*(?:and\s+)?(?:[A-Za-z0-9._-]+)?#\d+)+)/gi,
  words: /\brefs\b((?:[\s,]*(?:and\s+)?\([^()\n]*\))+)/gi,
};

/** The issues of one `Refs` list: numbers, and repo keys as `x#N`. @param {string} list
 * @param {VerbRepos["form"]} form @returns {string[]} */
const refsOf = (list, form) =>
  form === "words"
    ? issueKeysIn(list, form)
    : [...list.matchAll(/(?:[A-Za-z0-9._-]+)?#\d+/g)].map((m) => parseIssueRef(m[0])?.key ?? "");

/** Issues a pull request cites: `Refs #N` (any case, several) in the body, the title's cite
 * (`(#N)`, `(#N, slice K)`, `(#A, #B)`: issueKeysIn); in the `words` form `Refs (issue N)` and
 * `(issue N)`. A plain `#N` there names the CODE repo's issue, so it is not read as the tracker's.
 * A repo key (#265) is read as `x#N`: `(x#N)` in the title, `Refs x#N` or `Refs (x#N)`.
 * @param {string} title @param {string} body @param {VerbRepos["form"]} [form] @returns {string[]} */
export function prCitedIssues(title, body, form = "hash") {
  const out = issueKeysIn(title, form);
  for (const m of body.matchAll(REFS_LIST[form]))
    for (const n of refsOf(m[1] ?? "", form)) if (n && !out.includes(n)) out.push(n);
  return out;
}

/** After a merge, the line per cited issue that tells the orchestrator to move it on the board in
 * the same turn. The CLI cannot tell whether the merge went live (deploy-check decides), so the
 * flow's op "next" names the move (plugin/docs/flow/publish.md "## Next").
 * @param {string | number} num the merged PR @param {string[]} issues its cited issues */
export function boardMoveLines(num, issues) {
  if (!issues.length)
    return [
      `next: PR #${num} cites no issue — find its issue, then move it on the board now, in this same turn: ask the flow with op next for the move ({op:"next", issue:<N>}), then make it with op "flow".`,
    ];
  return issues.map((n) => {
    const arg = issueArg(n); // a repo key is text: quoted
    return `next: move issue ${issueLabel(n)} on the board now, in this same turn: ask the flow with op next for the move ({op:"next", issue:${arg}}), then make it with op "flow" ({op:"flow", issue:${arg}, to:<the move it names>}).`; // prettier-ignore
  });
}

/**
 * The merge decision of `pr merge` from facts already read (#105, #99): each cited issue's "How
 * far" and the PR's review receipts go to the ONE decision, ui/lib/merge-decision.js
 * `decideMerge`. No cited issue is judged as no "How far" line; an unreadable issue as an
 * unreadable line; the first deny wins. Pure, so a test drives it without `gh`.
 * @param {{ issues: { num: string | number, readable: boolean, howFar: import("./how-far.js").HowFar }[],
 *   headSha: unknown, comments: unknown, ways: import("../../lib/ways-of-working.js").WaysOfWorking | null,
 *   move: import("../../lib/merge-decision.js").MergeMove }} input
 * @returns {import("../../lib/merge-decision.js").MergeResult} */
export function prMergeDecision({ issues, headSha, comments, ways, move }) {
  const judged = issues.length ? issues : [{ num: "", readable: true, howFar: /** @type {const} */ ("none") }]; // prettier-ignore
  /** @type {import("../../lib/merge-decision.js").MergeResult | null} */ let allowed = null;
  for (const i of judged) {
    const howFar = i.readable ? i.howFar : "unclear";
    const v = decideMerge({ howFar, headSha, comments, ways, move });
    if (!v.allow) return i.num && v.code === "how-far" ? { ...v, reason: `${issueLabel(i.num)}: ${v.reason}` } : v; // prettier-ignore
    allowed ??= v;
  }
  return /** @type {import("../../lib/merge-decision.js").MergeResult} */ (allowed);
}

/** Is `repo` the framework's own repo (a framework-fix PR, #99)? Then its issue and "How far" are
 * read on that repo and the full stop list judges it. @param {string} repo */
function isFrameworkRepo(repo) {
  const fw = frameworkRepo(FRAMEWORK_DIR);
  return fw !== null && fw.toLowerCase() === repo.toLowerCase();
}

/** Exits 1 when GitHub's head `headRefOid` is not the commit `expect` (--expect-head, #163).
 * @param {unknown} headRefOid @param {string | number} num @param {string} expect */
function refuseOtherHead(headRefOid, num, expect) {
  const shown = typeof headRefOid === "string" ? headRefOid.trim().toLowerCase() : "";
  const want = expect.trim().toLowerCase();
  if (want === shown) return;
  refuseOnStops({
    stops: [`The merge expects head commit ${want || "(none given)"}, but GitHub shows ${shown || "no readable head"} for PR #${num}, so nothing is merged.`], // prettier-ignore
    flags: [],
  });
}

/** The merge check of `pr merge` (prMergeDecision); exits 1 on a deny, before any write call.
 * The develop → main pull request under pr-into-develop is move "merge-main", any other "merge".
 * With `expect` (--expect-head, #163) GitHub's head must be that commit, compared as
 * decideMerge reads a head (trimmed, lower case, whole sha), so the receipt is for it too.
 * @param {VerbRepos} repos @param {string | number} num @param {string} [expect]
 * @returns {{ sha: string, cited: string[], title: string, form: VerbRepos["form"], branch: string, keep: boolean, into: string }} */
function checkPrMerge(repos, num, expect) {
  const pr = ghNode(["pr", "view", String(num), "-R", repos.code, "--json", "title,body,baseRefName,headRefName,headRefOid,comments"]); // prettier-ignore
  if (expect !== undefined) refuseOtherHead(pr.headRefOid, num, expect);
  const framework = isFrameworkRepo(repos.code);
  const form = framework ? "hash" : repos.form;
  const nums = prCitedIssues(pr.title ?? "", pr.body ?? "", form);
  const ways = framework ? null : stopWays(waysHere());
  const into = pr.baseRefName ?? "";
  const move = ways?.way === "pr-into-develop" && into === ways.main ? "merge-main" : "merge";
  const issues = readContracts(framework ? repos.code : repos.issues, nums);
  const comments = Array.isArray(pr.comments) ? pr.comments.map((c) => c?.body) : null;
  const v = prMergeDecision({ issues, headSha: pr.headRefOid, comments, ways, move });
  if (!v.allow) refuseOnStops({ stops: [v.reason], flags: [] });
  const branch = typeof pr.headRefName === "string" ? pr.headRefName : "";
  const keep = keepHeadBranch(branch, ways);
  return { sha: String(v.sha), cited: nums, title: String(pr.title ?? ""), form, branch, keep, into }; // prettier-ignore
}

/** Is `branch` a long-lived branch a merge must not delete (#189)? Yes for `main`, `develop` and
 * the project's own main and develop names; no for every other branch. Pure.
 * @param {string} branch @param {import("../../lib/ways-of-working.js").WaysOfWorking | null} ways */
export function keepHeadBranch(branch, ways) {
  return ["main", "develop", ways?.main, ways?.develop].includes(branch);
}

/** The commit message argv `gh pr merge` gets (#161): squash and merge write subject
 * `<title> (PR #<n>)` (never `(#<n>)`, so `citedIssues` reads only issues) and one `Refs` body
 * line; with no cited issue an EMPTY `--body`, since gh sends a body only when the flag is set
 * (gh v2.82.1 pkg/cmd/pr/merge/merge.go:126-147, http.go:72-74) and GitHub's default squash body
 * is the commits' text. Only the first line of the title is used, so the subject is one line.
 * Rebase writes no message: nothing. Pure.
 * @param {{ method: string, title: string, num: string | number, issues: string[], form: VerbRepos["form"] }} pr
 * @returns {string[]} */
export function mergeMessageArgs({ method, title, num, issues, form }) {
  if (method === "rebase") return [];
  const refs = issues.map((n) => issueName(n, form));
  const body = refs.length ? `Refs ${refs.join(", ")}` : "";
  const first = (title.trim().split(/[\r\n\u0085\u2028\u2029]/)[0] ?? "").trim();
  return ["--subject", `${first} (PR #${num})`, "--body", body];
}

/** The contract check of `promote` (always a deploy move: "merged to main" under pr-into-develop,
 * the only way promote runs under) on the commits read locally after one fresh fetch of both
 * branches (promoteCommits; #236: a base repo commit is not read as ours); exits 1 on a stop or
 * an unreadable read. Returns the source commit it checked (the one the merge takes) and the base
 * commits of the update merges it brings (#236 slice 4).
 * @param {VerbRepos} repos @param {string} from @param {string} to @param {Ways} ways
 * @returns {{ checked: string, bases: string[] }} */
function checkPromoteContract(repos, from, to, ways) {
  /** @type {ReturnType<typeof promoteCommits>} */ let read;
  assertRemoteIs("origin", repos.code);
  try {
    read = promoteCommits("origin", from, to);
  } catch (e) {
    refuseOnStops({ stops: [`could not list the commits ${from} brings to ${to}: ${e instanceof Error ? e.message : String(e)}`], flags: [] }); // prettier-ignore
    throw e;
  }
  refuseOnStops(
    contractStops({
      move: "deploy",
      issues: readContracts(repos.issues, citedIssues(read.commits, repos.form)),
      what: `${from} → ${to}`,
      main: to,
      ways: stopWays(ways),
    }),
  );
  return { checked: read.from, bases: read.updates.map((m) => m.base) };
}

/** The gate before every merge: with `green` (--when-green) the pull request's own state and checks;
 * on every path (#256) the held-tests rule: a repo with the label run-tests merges only after a
 * real test run on the reviewed commit `sha`; without the label nothing changes. Exits 1 listing
 * what blocks. @param {string} repo @param {string | number} num @param {string} sha @param {boolean} green */
function mergeGate(repo, num, sha, green) {
  const blockers = green ? prGreenGate(repo, num) : [];
  const held = heldTestsCheck(repo, sha, num, gh);
  if (!held.ok) blockers.push(held.reason);
  if (!blockers.length) return;
  console.error(`${green ? "not green" : "held tests"} ✗ PR #${num} — NOT merged:`);
  for (const b of blockers) console.error(`  ${b}`);
  console.error(
    `re-run \`issuekit pr merge ${num}${green ? " --when-green" : ""}\` once clear (stale base? \`issuekit pr update ${num}\`; a conflict? \`${resolveCommand(String(num))}\`).`,
  );
  process.exit(1);
}

/** @param {string | number} num @param {Flags} flags */
export function cmdPrMerge(num, flags) {
  const repos = verbRepos(flags);
  const repo = repos.code;
  if (!num) throw new Error("pr merge needs a PR number");
  const asked = str(flags.method);
  const configured = asked ?? cfgOf().mergeMethod ?? "squash";
  if (!["squash", "merge", "rebase"].includes(configured))
    throw new Error("--method must be squash|merge|rebase");
  const expect = flags["expect-head"];
  if (expect === true) throw new Error("--expect-head needs a commit sha");
  const { sha, cited, title, form, branch, keep, into } = checkPrMerge(repos, num, str(expect));
  mergeGate(repo, num, sha, Boolean(flags["when-green"]));
  // #236: a pull request that brings base repo commits goes in only as a real merge.
  const plan = prMergePlan({ repo, num, into, method: configured, asked });
  refuseOnStops({ stops: plan.stops, flags: [] });
  const method = plan.method;
  const message = mergeMessageArgs({ method, title, num, issues: cited, form });
  // gh pr merge --help: "--match-head-commit SHA  Commit SHA that the pull request head must
  // match to allow merge" — a push after the review makes this merge fail.
  // A main or develop head (the develop → main pull request) is never deleted (#189).
  const del = keep ? [] : ["--delete-branch"];
  gh(["pr", "merge", String(num), "-R", repo, `--${method}`, ...del, "--match-head-commit", sha, ...message]); // prettier-ignore
  plumbMark("pr-merge");
  if (plan.bases.length) {
    const wrong = landedStops(repo, prLandedCommit(repo, num), plan.bases);
    if (wrong.length) refuseLanded(`PR #${num}`, wrong);
  }
  console.log(
    `merged ✓ PR #${num} (${method}, head branch ${branch} ${keep ? "kept" : "deleted"}). Merged ≠ done: run \`issuekit deploy-check\` before reporting this shipped.`,
  );
  console.log(
    "next: issuekit cleanup  (lists leftovers; --apply removes the merged local branch and worktree)",
  );
  for (const line of boardMoveLines(num, cited)) console.log(line);
}

// promote [--from A] [--to B]: server-side merge of `develop` into `main` (gh api merges), only
// under `pr-into-develop`; the names come from the `waysOfWorking` block. ONE deterministic
// call — replaces the "merge develop into main" agent dispatch; touches nothing local.
/** @param {Flags} flags */
export function cmdPromote(flags) {
  enterCodeFolder();
  assertMayWriteRemote("issuekit promote");
  const repos = verbRepos(flags);
  const repo = repos.code;
  const ways = waysHere();
  const { from, to } = promoteLane(flags, ways);
  // The merge takes the source commit that was checked, never the branch, which may have moved.
  const { checked, bases } = checkPromoteContract(repos, from, to, ways);
  // #236: a promote that brings base repo commits must be able to land as a real merge.
  if (bases.length) refuseOnStops({ stops: realMergeStops(repo, to), flags: [] }, "not promoted");
  const r = gh(["api", `repos/${repo}/merges`, "-f", `base=${to}`, "-f", `head=${checked}`], {
    allowFail: true,
  });
  if (r.status !== 0) {
    const msg = r.err || r.out;
    if (/409|conflict/i.test(msg))
      throw new Error(`promote ✗ ${from} → ${to}: merge CONFLICT — resolve via a PR, not a force`);
    throw new Error(`promote ✗ ${from} → ${to}: ${msg}`);
  }
  const full = (() => {
    try {
      const parsed = parseObject(r.out || "null");
      return typeof parsed?.sha === "string" ? parsed.sha : null;
    } catch {
      return null;
    }
  })();
  const sha = full?.slice(0, 7) ?? null;
  plumbMark("promote");
  if (full && bases.length) {
    const wrong = landedStops(repo, full, bases);
    if (wrong.length) refuseLanded(`${from} → ${to}`, wrong);
  }
  console.log(
    sha
      ? `promoted ✓ ${from} → ${to} (merge ${sha}, server-side). Verify: issuekit deploy-check.`
      : `promote ✓ ${to} already contains ${from} — nothing to do.`,
  );
}

// pr retarget <PR#> --base <branch>: change the PR base. A base change fires NO
// workflows — the follow-up update is printed so the check gap can't go unnoticed.
/** @param {string | number} num @param {Flags} flags */
export function cmdPrRetarget(num, flags) {
  const repo = resolveCodeRepo(flags);
  if (!num || !flags.base) throw new Error("pr retarget needs a PR number and --base <branch>");
  gh(["pr", "edit", String(num), "-R", repo, "--base", String(flags.base)]);
  plumbMark("pr-retarget");
  console.log(`retargeted ✓ PR #${num} → base ${flags.base}.`);
  console.log(
    `NOTE: a base change fires NO checks and the head sha did not move — existing green is STALE signal. Run: issuekit pr update ${num}`,
  );
}

/** @param {string[]} pos @param {Flags} flags */
export function cmdBranch(pos, flags) {
  enterCodeFolder();
  maybeSwitchUser(flags);
  const [a, b] = pos;
  if (a === "sync") {
    cmdBranchSync(b ?? "", flags);
    return;
  }
  if (a === "update") {
    const ways = waysHere();
    const toMain = ways?.model === "push-to-main" ? ways.prod : null;
    cmdBranchUpdate(b ?? "", prTarget(flags, ways), flags, ways ? [ways.dev, ways.prod] : [], toMain); // prettier-ignore
    return;
  }
  if (/^\d+$/.test(a ?? "")) {
    cmdBranchNew(a ?? "", flags);
    return;
  }
  throw new Error("branch usage: branch <#> | branch update <#> | branch sync <name> | branch contained <name>"); // prettier-ignore
}

/** @param {string[]} pos @param {Flags} flags */
export function cmdPr(pos, flags) {
  enterCodeFolder();
  const [a, b] = pos;
  // `pr update --resolve` merges locally and pushes nothing, so the remote-write refusal is not its.
  if (a === "update" && flags.resolve) {
    cmdPrResolve(b ?? "", flags);
    return;
  }
  // Every other pr verb writes (create, update-branch, merge, edit): refused before any call.
  assertMayWriteRemote(`issuekit pr ${pos.join(" ")}`.trim());
  maybeSwitchUser(flags);
  if (a === "update") {
    cmdPrUpdate(b ?? "", flags);
    return;
  }
  if (a === "merge") {
    cmdPrMerge(b ?? "", flags);
    return;
  }
  if (a === "retarget") {
    cmdPrRetarget(b ?? "", flags);
    return;
  }
  if (/^\d+$/.test(a ?? "")) {
    cmdPrNew(a ?? "", flags);
    return;
  }
  throw new Error(
    "pr usage: pr <issue#> | pr update <PR#> [--rebase] | pr update <PR#> --resolve | pr merge <PR#> [--method m] [--when-green] | pr retarget <PR#> --base <branch>",
  );
}
