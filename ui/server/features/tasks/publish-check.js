// The Publish → Waiting for the proof check (#131): may an issue leave Publish? `publishReady`
// is pure: facts in, `{ ready }` or the plain list of what is missing out (the MOVE_CHECKS shape
// of flow-task.js). `gatherPublishFacts` reads those facts, every read synchronous with a
// timeout so the synchronous board move can call it; a read that fails becomes a
// "cannot read …" line, never a pass (fail closed). Nothing is stored: each move reads again.
// It must not import ui/server/core/config.js (flow-task.js loads in a hook process).
import { readHowFar } from "../../cli/how-far.js";
import { prCitedIssues } from "../../cli/issuekit-plumb.js";
import { citedIssues } from "../../cli/issuekit-push.js";
import { run, configuredRepo, projectConfig } from "../../cli/issuekit-lib.js";
import { runOfCommit, READ_TIMEOUT_MS } from "../../cli/ci-run.js";
import { readWaysOfWorking } from "../../../lib/ways-of-working.js";

/** @typedef {import("../../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("../../cli/how-far.js").HowFar} HowFar */
/** @typedef {import("../../cli/ci-run.js").CommitRun} CommitRun */

/** Milliseconds ALL reads of one check may take together (one read alone: READ_TIMEOUT_MS of
 * ci-run.js). Each read gets min(READ_TIMEOUT_MS, time left); past it no read starts and the
 * check refuses with "GitHub did not answer within <n> s", so a move never holds the server long. */
export const CHECK_DEADLINE_MS = 30_000;

/** A pull request citing the issue, into the way's target branch.
 * @typedef {{ number: number, merged: boolean, mergeCommit: string, headRefName: string,
 *   headRefOid: string }} CitingPr */

/**
 * Everything the check reads. `errors`: "cannot read …" lines (any one refuses the move).
 * `pr`: the newest PR citing #N into the target (closed unmerged ones ignored), null when none.
 * `promotion`: under pr-into-develop + go live, the merged develop → main PR whose head contains
 * the develop merge commit. `mainCommit`: under push-to-main, the newest commit on main whose
 * subject cites (#N). `run`: the deploy run of the landing commit (null when not read).
 * `branchLeft` / `worktrees`: local leftovers of the PR's head branch in the project folder.
 * @typedef {{ issue: string, errors: string[], howFar: HowFar, ways: WaysOfWorking | null,
 *   pr: CitingPr | null, promotion: { number: number, mergeCommit: string } | null,
 *   mainCommit: string | null, deployWorkflow: string, run: CommitRun | null,
 *   branchLeft: boolean, worktrees: string[], note?: string }} PublishFacts */

/** @typedef {{ ready: true } | { ready: false, missing: string }} Readiness */

const KEPT = "kept until it reaches main";

/** @param {string} sha */
const sha7 = (sha) => sha.slice(0, 7);

/** The branch the way's pull requests go into; null under push-to-main.
 * @param {WaysOfWorking} w @returns {string | null} */
export const prTargetOf = (w) =>
  w.way === "pr-into-main" ? w.main : w.way === "pr-into-develop" ? (w.develop ?? null) : null;

/** The commit that lands on main for this issue, or null when it is not known (yet).
 * pr-into-main: the PR's merge commit; pr-into-develop: the merge commit of the develop → main
 * PR that contains the develop merge; push-to-main: the newest commit on main citing (#N).
 * @param {Pick<PublishFacts, "ways" | "pr" | "promotion" | "mainCommit">} f @returns {string | null} */
export function landingCommit(f) {
  if (!f.ways) return null;
  if (f.ways.way === "push-to-main") return f.mainCommit;
  if (!f.pr?.merged) return null;
  if (f.ways.way === "pr-into-main") return f.pr.mergeCommit || null;
  return f.promotion?.mergeCommit ?? null;
}

/** The missing line of a deploy run, "" when it is green. @param {CommitRun | null} r @param {string} sha */
function runMissing(r, sha) {
  if (r?.state === "success") return "";
  if (r?.state === "running")
    return `the deploy run of ${sha7(sha)} is still running: ${r.url} — watch it until it ends, then ask for the move again`;
  if (r?.state === "failed")
    return `the deploy run of ${sha7(sha)} failed at ${r.failedStep}: ${r.url}`;
  return `no deploy run for ${sha7(sha)} yet`;
}

/** Go live's part: the landing commit and, with goLive ci, its green run.
 * @param {PublishFacts} f @param {WaysOfWorking} w @returns {string[]} */
function liveMissing(f, w) {
  const landing = landingCommit(f);
  if (!landing) {
    if (w.way === "pr-into-develop" && f.pr?.merged)
      return [`no develop → main pull request containing ${sha7(f.pr.mergeCommit)} is merged`];
    if (w.way === "push-to-main") return [`no commit on ${w.main} cites (#${f.issue})`];
    return [];
  }
  if (w.goLive === "none") return [];
  if (!f.deployWorkflow) return ["no deploy workflow is set: add deployWorkflow to .issuekit.json"];
  const line = runMissing(f.run, landing);
  return line ? [line] : [];
}

/** The leftovers of the head branch. @param {PublishFacts} f @returns {string[]} */
function leftoverMissing(f) {
  const out = [];
  if (f.branchLeft)
    out.push(`branch ${f.pr?.headRefName} is still there — run issuekit cleanup --apply`);
  for (const p of f.worktrees) out.push(`worktree ${p} is still there`);
  return out;
}

/** The PR ways. @param {PublishFacts} f @param {WaysOfWorking} w @returns {string[]} */
function prWayMissing(f, w) {
  if (!f.pr) return [`no pull request cites #${f.issue}`];
  if (f.howFar === "pr") return [];
  if (!f.pr.merged) return [`the pull request #${f.pr.number} is not merged`];
  const keep = w.way === "pr-into-develop" && f.howFar === "merged";
  return [...(keep ? [] : leftoverMissing(f)), ...(f.howFar === "live" ? liveMissing(f, w) : [])];
}

/**
 * May the issue leave Publish for Waiting for the proof? Pure.
 * @param {PublishFacts} f @returns {Readiness}
 */
export function publishReady(f) {
  /** @type {string[]} */ let missing = [...f.errors];
  if (!missing.length) {
    const w = f.ways;
    if (!w)
      missing = [
        "cannot read the way of working: .xenomoon/settings.json has no valid waysOfWorking block",
      ];
    else if (!["pr", "merged", "live"].includes(f.howFar))
      missing = ["How far is missing or unreadable"];
    else if (w.way === "push-to-main")
      missing = f.howFar === "live" || !f.mainCommit ? liveMissing(f, w) : [];
    else missing = prWayMissing(f, w);
  }
  return missing.length ? { ready: false, missing: missing.join("; ") } : { ready: true };
}

// ── reading the facts ────────────────────────────────────────────────────────

/** The timeout of the next process: min(READ_TIMEOUT_MS, time left); throws once the check's
 * deadline has passed. @typedef {() => number} Slice */

/**
 * Injectable readers. `gh` / `git` return stdout and throw on failure (git runs in projectDir);
 * `ways` reads the way of working; `config` the project's `.issuekit.json` (null: none);
 * `repo` the GitHub owner/name of the project folder. Each gets a Slice as its second argument
 * (the default readers time every process they start with it). `now`: the clock in ms.
 * @typedef {{ gh?: (args: string[], slice: Slice) => string,
 *   git?: (args: string[], slice: Slice) => string,
 *   ways?: (dir: string, slice: Slice) => WaysOfWorking | null,
 *   config?: (dir: string, slice: Slice) => { deployWorkflow?: string } | null,
 *   repo?: (dir: string, slice: Slice) => string, now?: () => number }} PublishDeps */

/** One check's deadline. `wrap` makes a reader refuse to start past it, and turns any failure
 * past it into "GitHub did not answer within <n> s — ask for the move again".
 * @param {() => number} now */
function budgetOf(now) {
  const end = now() + CHECK_DEADLINE_MS;
  const late = () =>
    new Error(
      `GitHub did not answer within ${CHECK_DEADLINE_MS / 1000} s — ask for the move again`,
    );
  /** @type {Slice} */
  const slice = () => {
    const left = end - now();
    if (left <= 0) throw late();
    return Math.min(READ_TIMEOUT_MS, left);
  };
  /** @template A, T @param {(a: A, slice: Slice) => T} read @returns {(a: A) => T} */
  const wrap = (read) => (a) => {
    slice();
    try {
      return read(a, slice);
    } catch (e) {
      if (end - now() <= 0) throw late();
      throw e;
    }
  };
  return { wrap };
}

/** The default runner, each process timed by the slice. @param {string} cmd @param {string} [cwd] */
const timed = (cmd, cwd) => (/** @type {string[]} */ args, /** @type {Slice} */ slice) =>
  run(cmd, args, { cwd, timeout: slice() }).out;

/** @param {Slice} slice */
const sliced = (slice) =>
  /** @type {typeof run} */ ((cmd, args, o) => run(cmd, args, { ...o, timeout: slice() }));

/** The project's repo: the workspace manifest / `.issuekit.json`, else gh in the folder.
 * @param {string} dir @param {Slice} slice @returns {string} */
function defaultRepo(dir, slice) {
  const c = projectConfig(dir, { run: sliced(slice) });
  return (
    configuredRepo(dir, c) ??
    timed("gh", dir)(["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], slice)
  );
}

/** @param {unknown} e */
const reason = (e) =>
  (e instanceof Error ? e.message : String(e)).replace(/^cannot read [^:]*: /, "");

/** Runs one read; a throw becomes an error line and `fallback`.
 * @template T @param {string[]} errors @param {string} what @param {() => T} read @param {T} fallback @returns {T} */
function attempt(errors, what, read, fallback) {
  try {
    return read();
  } catch (e) {
    errors.push(`cannot read ${what}: ${reason(e)}`);
    return fallback;
  }
}

/** @param {string} out @returns {unknown} */
const json = (out) => JSON.parse(out || "null");

/** The rows of gh's pull request and commit lists, as far as this file reads them.
 * @typedef {{ number?: number, title?: string, body?: string, state?: string,
 *   baseRefName?: string, headRefName?: string, headRefOid?: string,
 *   mergeCommit?: { oid?: string } | null, sha?: string, commit?: { message?: string } }} GhRow */

/** gh's answer as a list; throws when it is not one. @param {string} out @returns {GhRow[]} */
const rows = (out) => {
  /** @type {unknown} */
  const v = json(out);
  if (!Array.isArray(v)) throw new Error("gh did not answer a list");
  /** @type {GhRow[]} */
  const list = v;
  return list;
};

/** The listing sizes of the citing search, one gh call each. gh pr list has no page flag, only
 * `--limit` (gh 2.82.1 `gh pr list --help`), so a "next page" is the same search with a larger
 * limit. GitHub search returns at most 1000 results (checked live: --limit 1200 on cli/cli answers
 * 1000), so 1000 is the last size: a full 1000 with
 * no citing PR is an incomplete listing and refuses. */
const CITING_LIMITS = [50, 200, 1000];

/** The PR citing #N into `base` that decides: the NEWEST one (highest number), merged or open;
 * a PR closed without a merge is ignored. So a fix PR opened after a merged one (a failed proof)
 * decides, and it must merge too. The search asks for the PRs into `base` (`--base`), newest
 * first (`sort:created-desc`, GitHub's issue/PR search sort qualifier, honoured by gh pr list
 * --search — checked live on gh 2.82.1), so every PR newer than the last row is in the list and
 * the highest citing number in it is the newest overall. With no citing PR in a full listing the
 * search grows (CITING_LIMITS) until one cites or the results end (fewer rows than asked); the
 * check's deadline still bounds it (io.gh throws). `prCitedIssues` (the `Refs #N` / `(#N)` reader
 * of `issuekit pr merge`) decides what cites.
 * @param {(a: string[]) => string} gh @param {string} repo @param {string} n @param {string} base
 * @returns {CitingPr | null} */
function citingPr(gh, repo, n, base) {
  const fields = "number,title,body,state,baseRefName,headRefName,headRefOid,mergeCommit";
  const query = `${n} in:title,body sort:created-desc`;
  for (const limit of CITING_LIMITS) {
    const args = ["--base", base, "--search", query, "--limit", String(limit), "--json", fields];
    const all = rows(gh(["pr", "list", "-R", repo, "--state", "all", ...args]));
    const pick = newestCiting(all, n, base);
    if (pick) return pick;
    if (all.length < limit) return null;
  }
  throw new Error(`more than ${CITING_LIMITS.at(-1)} pull requests match #${n} and none cites it`);
}

/** The newest row into `base` that cites #N, merged or open, as a CitingPr.
 * @param {GhRow[]} all @param {string} n @param {string} base @returns {CitingPr | null} */
function newestCiting(all, n, base) {
  const list = all.filter(
    (p) =>
      p.baseRefName === base &&
      (p.state === "MERGED" || p.state === "OPEN") &&
      prCitedIssues(p.title ?? "", p.body ?? "").includes(n),
  );
  const pick = list.sort((a, b) => Number(b.number) - Number(a.number))[0];
  if (!pick) return null;
  return {
    number: Number(pick.number),
    merged: pick.state === "MERGED",
    mergeCommit: pick.mergeCommit?.oid ?? "",
    headRefName: pick.headRefName ?? "",
    headRefOid: pick.headRefOid ?? "",
  };
}

/** The newest merged develop → main PR whose head commit (`headRefOid`) contains `sha`, whatever its
 * merge method. Containment by the GitHub compare API `compare/<sha>...<head>`: status "ahead"
 * or "identical" means `sha` is an ancestor of the head; no local fetch needed.
 * @param {(a: string[]) => string} gh @param {string} repo @param {WaysOfWorking} w @param {string} sha */
function promotionOf(gh, repo, w, sha) {
  const list = ["--limit", "20", "--json", "number,headRefOid,mergeCommit"];
  const head = ["--base", w.main, "--head", w.develop ?? ""];
  const merged = rows(gh(["pr", "list", "-R", repo, "--state", "merged", ...head, ...list]));
  for (const p of merged.sort((a, b) => Number(b.number) - Number(a.number))) {
    const cmp = `repos/${repo}/compare/${sha}...${p.headRefOid ?? ""}`;
    const status = gh(["api", cmp, "--jq", ".status"]).trim();
    if (status === "ahead" || status === "identical")
      return { number: Number(p.number), mergeCommit: p.mergeCommit?.oid ?? "" };
  }
  return null;
}

/** The newest commit on main whose subject cites (#N): main's commits page by page, newest
 * first, until one cites or history ends (bounded by the check's deadline, which throws).
 * @param {(a: string[]) => string} gh @param {string} repo @param {string} main @param {string} n */
function mainCommitOf(gh, repo, main, n) {
  const PER_PAGE = 100;
  for (let page = 1; ; page++) {
    const q = `sha=${encodeURIComponent(main)}&per_page=${PER_PAGE}&page=${page}`;
    const list = rows(gh(["api", `repos/${repo}/commits?${q}`]));
    const hit = list.find((c) =>
      citedIssues([{ subject: (c.commit?.message ?? "").split("\n")[0] ?? "" }]).includes(n),
    );
    if (hit) return hit.sha ?? null;
    if (list.length < PER_PAGE) return null;
  }
}

/** Local branch and worktrees of `head` in the project folder.
 * @param {(a: string[]) => string} git @param {string} head */
function leftovers(git, head) {
  const branchLeft = git(["branch", "--list", head]).trim() !== "";
  const worktrees = git(["worktree", "list", "--porcelain"])
    .split(/\n\s*\n/)
    .filter((b) => b.split("\n").includes(`branch refs/heads/${head}`))
    .map((b) => (b.split("\n")[0] ?? "").replace(/^worktree /, ""));
  return { branchLeft, worktrees };
}

/** The deploy workflow of the project's `.issuekit.json` (where `issuekit deploy-check` reads it).
 * @param {string} dir */
const defaultConfig = (dir, /** @type {Slice} */ slice) =>
  projectConfig(dir, { run: sliced(slice) })?.cfg ?? null;

/** The PR side: the citing PR, its leftovers, the promotion PR (develop + go live).
 * @param {PublishFacts} f @param {{ gh: (a: string[]) => string, git: (a: string[]) => string }} io (deadline-wrapped)
 * @param {string} repo @param {WaysOfWorking} ways @param {string} target */
function gatherPr(f, io, repo, ways, target) {
  const e = f.errors;
  f.pr = attempt(
    e,
    `the pull requests citing #${f.issue}`,
    () => citingPr(io.gh, repo, f.issue, target),
    null,
  );
  const pr = f.pr;
  if (!pr?.merged || f.howFar === "pr") return;
  const none = { branchLeft: false, worktrees: [] };
  Object.assign(
    f,
    attempt(
      e,
      `the local branch and worktrees of ${pr.headRefName}`,
      () => leftovers(io.git, pr.headRefName),
      none,
    ),
  );
  if (ways.way !== "pr-into-develop") return;
  if (f.howFar === "merged") f.note = KEPT;
  else
    f.promotion = attempt(
      e,
      `the ${ways.develop} → ${ways.main} pull requests`,
      () => promotionOf(io.gh, repo, ways, pr.mergeCommit),
      null,
    );
}

/**
 * Read the facts publishReady needs for issue `issue` of the project at `projectDir`.
 * @param {string | number} issue @param {string} projectDir @param {PublishDeps} [deps]
 * @returns {PublishFacts}
 */
export function gatherPublishFacts(issue, projectDir, deps = {}) {
  const n = String(issue).replace(/^#/, "");
  const { wrap } = budgetOf(deps.now ?? Date.now);
  const io = { gh: wrap(deps.gh ?? timed("gh")), git: wrap(deps.git ?? timed("git", projectDir)) };
  /** @type {PublishFacts} */
  const f = {
    issue: n,
    errors: [],
    howFar: "none",
    ways: null,
    pr: null,
    promotion: null,
    mainCommit: null,
    deployWorkflow: "",
    run: null,
    branchLeft: false,
    worktrees: [],
  };
  const e = f.errors;
  const ways = attempt(
    e,
    "the way of working",
    () => wrap(deps.ways ?? readWaysOfWorking)(projectDir),
    null,
  );
  const repo = attempt(
    e,
    `the GitHub repo of ${projectDir}`,
    () => wrap(deps.repo ?? defaultRepo)(projectDir),
    "",
  );
  if (!ways || !repo) return f;
  f.ways = ways;
  const issueBody = () =>
    /** @type {{ body?: unknown } | null} */ (
      json(io.gh(["issue", "view", n, "-R", repo, "--json", "body"]))
    )?.body;
  f.howFar = attempt(e, `issue #${n}`, () => readHowFar(issueBody()), "none");
  const target = prTargetOf(ways);
  if (target) gatherPr(f, io, repo, ways, target);
  else if (f.howFar !== "none")
    f.mainCommit = attempt(
      e,
      `the commits on ${ways.main}`,
      () => mainCommitOf(io.gh, repo, ways.main, n),
      null,
    );
  if (f.howFar !== "live" || ways.goLive !== "ci") return f;
  f.deployWorkflow = attempt(
    e,
    "the deploy workflow",
    () => wrap(deps.config ?? defaultConfig)(projectDir)?.deployWorkflow ?? "",
    "",
  );
  const sha = landingCommit(f);
  if (sha && f.deployWorkflow)
    f.run = attempt(
      e,
      `the deploy run of ${sha7(sha)}`,
      () =>
        runOfCommit({ repo, workflow: f.deployWorkflow, branch: ways.main, sha }, { gh: io.gh }),
      null,
    );
  return f;
}
