// The Publish → Waiting for the proof check (#131): may an issue leave Publish? `publishReady`
// is pure: facts in, `{ ready }` or the plain list of what is missing out (the MOVE_CHECKS shape
// of flow-task.js). `gatherPublishFacts` reads those facts, every read synchronous with a
// timeout so the synchronous board move can call it; a read that fails becomes a
// "cannot read …" line, never a pass (fail closed). Nothing is stored: each move reads again.
// It must not import ui/server/core/config.js (flow-task.js loads in a hook process).
import { readHowFar } from "../../cli/how-far.js";
import { prCitedIssues } from "../../cli/issuekit-plumb.js";
import { citedIssues } from "../../cli/issuekit-push.js";
import { run, codeFolder, configuredRepo, projectConfig, projectGithub } from "../../cli/issuekit-lib.js"; // prettier-ignore
import { runOfCommit, READ_TIMEOUT_MS } from "../../cli/ci-run.js";
import { readWaysOfWorking } from "../../../lib/ways-of-working.js";
import { STOP_IDS, routeStop, stopAllows, stopRoute } from "../../../lib/stop-points.js";
import { issueRefForm, renderIssueRef } from "../../../lib/github-context.js";
import { deploysOnPush, projectWorkflows } from "../../../lib/deploy-workflows.js";

/** @typedef {import("../../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("../../cli/issuekit-lib.js").VerbRepos} VerbRepos */
/** @typedef {import("../../cli/how-far.js").HowFar} HowFar */
/** @typedef {import("../../cli/ci-run.js").CommitRun} CommitRun */
/** @typedef {import("../../../lib/stop-points.js").StopId} StopId */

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
 * `promotion`: under pr-into-develop, the develop → main PR whose head contains the develop merge
 * commit: an open one at pr-main, a merged one at the route's last point (#151). `mainCommit`: under push-to-main, the newest commit on main whose
 * subject cites (#N). `run`: the deploy run of the landing commit (null when not read).
 * `deployWorkflow`: the workflow whose run is read; `deployFound`: set only when `.issuekit.json`
 * names none, the workflows of the code folder that deploy on push to main (one is then used, #138).
 * `branchLeft` / `worktrees`: local leftovers of the PR's head branch in the project folder.
 * @typedef {{ issue: string, errors: string[], howFar: HowFar, ways: WaysOfWorking | null,
 *   pr: CitingPr | null, promotion: { number: number, mergeCommit: string } | null,
 *   mainCommit: string | null, deployWorkflow: string, deployFound?: string[], run: CommitRun | null,
 *   branchLeft: boolean, worktrees: string[], note?: string, form?: VerbRepos["form"] }} PublishFacts */
// `form`: how the project cites an issue (#140); omitted = "hash" (`#N` / `(#N)`).

/** The issue as the check's lines name it: `#N` in the `hash` form, `(issue N)` in `words`.
 * @param {string} n @param {VerbRepos["form"]} [form] */
const issueName = (n, form = "hash") =>
  form === "words" ? renderIssueRef(Number(n), form) : `#${n}`;

/** `note`: on a pass, the deploy workflow the check found itself (#138).
 * @typedef {{ ready: true, note?: string } | { ready: false, missing: string }} Readiness */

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

/** The found deploy workflow as the check names it, "" when `.issuekit.json` set it (#138): the
 * detection matches triggers only, so the owner sees which workflow was trusted.
 * @param {Pick<PublishFacts, "deployWorkflow" | "deployFound">} f */
const foundNote = (f) =>
  f.deployFound && f.deployWorkflow
    ? `deploy workflow ${f.deployWorkflow} (found, not set in .issuekit.json)`
    : "";

/** No deploy workflow: what the detection found. @param {PublishFacts} f @param {WaysOfWorking} w */
function noWorkflow(f, w) {
  const found = f.deployFound ?? [];
  const set = "set deployWorkflow in .issuekit.json";
  if (found.length > 1)
    return `several workflows deploy on push to ${w.main}: ${found.join(", ")} — ${set}`;
  return `no workflow deploys on push to ${w.main} — ${set}`;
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

/** The legacy "go live" line is the one value that asks for the deploy run (with goLive ci): a
 * stop id that lands on main checks the landing only, so "merged" keeps today's result (#151).
 * @param {Pick<PublishFacts, "howFar">} f */
const wantsRun = (f) => f.howFar === "live";

/** A stop on main: the landing commit and, when the line asks for it (wantsRun), its green run.
 * @param {PublishFacts} f @param {WaysOfWorking} w @returns {string[]} */
function liveMissing(f, w) {
  const landing = landingCommit(f);
  if (!landing) {
    if (w.way === "pr-into-develop" && f.pr?.merged)
      return [`no develop → main pull request containing ${sha7(f.pr.mergeCommit)} is merged`];
    if (w.way === "push-to-main")
      return [`no commit on ${w.main} cites ${renderIssueRef(Number(f.issue), f.form ?? "hash")}`];
    return [];
  }
  if (w.goLive === "none" || !wantsRun(f)) return [];
  if (!f.deployWorkflow) return [noWorkflow(f, w)];
  const line = runMissing(f.run, landing);
  const via = foundNote(f);
  return line ? [via ? `${line} (${via})` : line] : [];
}

/**
 * The stop Publish holds the issue to (#151): `routeStop` on the project's route, and a stop id
 * past the route's end reads as its last point (the legacy "pull request opened" / "merged"
 * under push-to-main read as the push to main). Null: no line, or one that cannot be read.
 * @param {HowFar} howFar @param {WaysOfWorking} ways @returns {StopId | null} */
export function publishStop(howFar, ways) {
  const at = routeStop(howFar, ways);
  if (at || !STOP_IDS.includes(/** @type {StopId} */ (howFar))) return at;
  return stopRoute(ways).at(-1) ?? null;
}

/** Does the stop land on main: the route's last point (#151)? Then Publish also needs the
 * landing commit, and the head branch and worktree gone.
 * @param {StopId | null} stop @param {WaysOfWorking | null} ways */
const landsOnMain = (stop, ways) => !!ways && stop !== null && stop === stopRoute(ways).at(-1);

/** The leftovers of the head branch. @param {PublishFacts} f @returns {string[]} */
function leftoverMissing(f) {
  const out = [];
  if (f.branchLeft)
    out.push(`branch ${f.pr?.headRefName} is still there — run issuekit cleanup --apply`);
  for (const p of f.worktrees) out.push(`worktree ${p} is still there`);
  return out;
}

/** The PR ways: push expects no pull request; pr an open one; a merge stop its merge; the
 * branch and worktree go, and the landing is checked, only once the stop lands on main.
 * @param {PublishFacts} f @param {WaysOfWorking} w @param {StopId} stop @returns {string[]} */
function prWayMissing(f, w, stop) {
  if (!stopAllows(stop, "pr", w)) return [];
  if (!f.pr) return [`no pull request cites ${issueName(f.issue, f.form)}`];
  if (!stopAllows(stop, "merge", w)) return [];
  if (!f.pr.merged) return [`the pull request #${f.pr.number} is not merged`];
  if (landsOnMain(stop, w)) return [...leftoverMissing(f), ...liveMissing(f, w)];
  if (!stopAllows(stop, "pr-main", w) || f.promotion) return [];
  return [`no open ${w.develop} → ${w.main} pull request contains ${sha7(f.pr.mergeCommit)}`];
}

/** What Publish expects at the stop: nothing pushed at no commit / commit; under push-to-main
 * the push is the landing on main. @param {PublishFacts} f @param {WaysOfWorking | null} w
 * @param {StopId | null} stop @returns {string[]} */
function stopMissing(f, w, stop) {
  if (!w)
    return ["cannot read the way of working: .xenomoon/settings.json has no valid waysOfWorking block"]; // prettier-ignore
  if (!stop) return ["How far is missing or unreadable"];
  if (!stopAllows(stop, "push", w)) return [];
  if (w.way === "push-to-main") return liveMissing(f, w);
  return prWayMissing(f, w, stop);
}

/**
 * What the facts show landed (#155): "merged" when GitHub answered the issue's pull request as
 * merged (under pr-into-develop: merged into develop, not yet on main) or, under push-to-main, a
 * commit on main cites the issue; undefined otherwise (a stop before the push or the merge reads
 * neither). @param {PublishFacts} f @returns {"merged" | undefined}
 */
export const landingOf = (f) =>
  (f.ways?.way === "push-to-main" ? f.mainCommit : f.pr?.merged) ? "merged" : undefined;

/**
 * May the issue leave Publish for Waiting for the proof? Pure.
 * @param {PublishFacts} f @returns {Readiness}
 */
export function publishReady(f) {
  const w = f.ways;
  const stop = w ? publishStop(f.howFar, w) : null;
  const missing = f.errors.length ? f.errors : stopMissing(f, w, stop);
  if (missing.length) return { ready: false, missing: missing.join("; ") };
  const note = w?.goLive === "ci" && wantsRun(f) ? foundNote(f) : "";
  return note ? { ready: true, note } : { ready: true };
}

/**
 * The board move's answer (#155): publishReady, and on a pass what the facts show landed
 * (landingOf), which the move records on the flow state (flow-task.landing.js).
 * @param {PublishFacts} f @returns {Readiness | { ready: true, note?: string, landing: "merged" }}
 */
export function publishVerdict(f) {
  const r = publishReady(f);
  const landing = r.ready ? landingOf(f) : undefined;
  return r.ready && landing ? { ...r, landing } : r;
}

// ── reading the facts ────────────────────────────────────────────────────────

/** The timeout of the next process: min(READ_TIMEOUT_MS, time left); throws once the check's
 * deadline has passed. @typedef {() => number} Slice */

/**
 * Injectable readers. `gh` / `git` return stdout and throw on failure (git runs in projectDir);
 * `ways` reads the way of working; `config` the project's `.issuekit.json` (null: none);
 * `workflows` the workflow files of the code folder (read only when the config names no deploy
 * workflow, #138); `repo` the GitHub owner/name of the project folder, or (#140) its `{ code, issues, form }`:
 * pull requests, commits and runs on `code`, the issue on `issues`, citations in `form`. Each gets
 * a Slice as its second argument (the default readers time every process they start with it).
 * `now`: the clock in ms. `run`: the process runner of the default readers (issuekit-lib `run`).
 * @typedef {{ gh?: (args: string[], slice: Slice) => string,
 *   git?: (args: string[], slice: Slice) => string,
 *   ways?: (dir: string, slice: Slice) => WaysOfWorking | null,
 *   config?: (dir: string, slice: Slice) => { deployWorkflow?: string } | null,
 *   workflows?: (dir: string, slice: Slice) => import("../../../lib/deploy-workflows.js").WorkflowFile[],
 *   repo?: (dir: string, slice: Slice) => string | VerbRepos, now?: () => number,
 *   run?: typeof run }} PublishDeps */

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

/** The default runner, each process timed by the slice. @param {typeof run} exec
 * @param {string} cmd @param {string} [cwd] */
const timed = (exec, cmd, cwd) => (/** @type {string[]} */ args, /** @type {Slice} */ slice) =>
  exec(cmd, args, { cwd, timeout: slice() }).out;

/** @param {typeof run} exec @param {Slice} slice */
const sliced = (exec, slice) =>
  /** @type {typeof run} */ ((cmd, args, o) => exec(cmd, args, { ...o, timeout: slice() }));

/** The project's repos (#140). Code: the workspace manifest / `.issuekit.json`, else gh in the
 * folder. Issues and form: the settings' `github` block through `projectGithub` and
 * `issueRefForm`, as `verbRepos` composes them (no `issuesRepo`: the code repo, `hash`).
 * @param {typeof run} exec @returns {(dir: string, slice: Slice) => VerbRepos} */
const defaultRepo = (exec) => (dir, slice) => {
  const c = projectConfig(dir, { run: sliced(exec, slice) });
  const code =
    configuredRepo(dir, c) ??
    timed(
      exec,
      "gh",
      dir,
    )(["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], slice);
  const github = projectGithub(dir, c);
  return {
    code,
    issues: github?.issuesRepo ?? code,
    form: issueRefForm({ codeRepo: code, github }),
  };
};

/** A `repo` reader's answer as the three repos: a bare string is one repo for all, `hash`.
 * Null when a repo is empty (the check stops there, as with no repo).
 * @param {string | VerbRepos} r @returns {VerbRepos | null} */
function reposOf(r) {
  /** @type {VerbRepos} */
  const repos = typeof r === "string" ? { code: r, issues: r, form: "hash" } : r;
  return repos.code && repos.issues ? repos : null;
}

/** Reads How far from the issue, on the ISSUES repo; sets `f.form` when it is not `hash` (#140).
 * @param {PublishFacts} f @param {(a: string[]) => string} gh @param {VerbRepos} repos */
function readIssue(f, gh, repos) {
  const n = f.issue;
  if (repos.form !== "hash") f.form = repos.form;
  const body = () =>
    /** @type {{ body?: unknown } | null} */ (
      json(gh(["issue", "view", n, "-R", repos.issues, "--json", "body"]))
    )?.body;
  const what = f.form ? `issue ${n} of ${repos.issues}` : `issue #${n}`;
  f.howFar = attempt(f.errors, what, () => readHowFar(body()), "none");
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
 * In the `words` form (#140) only `Refs (issue N)` / `(issue N)` cite: a `#N` names the code
 * repo's own issue N.
 * @param {(a: string[]) => string} gh @param {string} repo the CODE repo @param {string} n
 * @param {string} base @param {VerbRepos["form"]} form
 * @returns {CitingPr | null} */
function citingPr(gh, repo, n, base, form) {
  const fields = "number,title,body,state,baseRefName,headRefName,headRefOid,mergeCommit";
  const query = `${n} in:title,body sort:created-desc`;
  for (const limit of CITING_LIMITS) {
    const args = ["--base", base, "--search", query, "--limit", String(limit), "--json", fields];
    const all = rows(gh(["pr", "list", "-R", repo, "--state", "all", ...args]));
    const pick = newestCiting(all, n, base, form);
    if (pick) return pick;
    if (all.length < limit) return null;
  }
  const name = issueName(n, form);
  throw new Error(
    `more than ${CITING_LIMITS.at(-1)} pull requests match ${name} and none cites it`,
  );
}

/** The newest row into `base` that cites #N, merged or open, as a CitingPr.
 * @param {GhRow[]} all @param {string} n @param {string} base @param {VerbRepos["form"]} form
 * @returns {CitingPr | null} */
function newestCiting(all, n, base, form) {
  const list = all.filter(
    (p) =>
      p.baseRefName === base &&
      (p.state === "MERGED" || p.state === "OPEN") &&
      prCitedIssues(p.title ?? "", p.body ?? "", form).includes(n),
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

/** The newest develop → main PR in `state` (open at pr-main, merged at merged-main) whose head
 * commit (`headRefOid`) contains `sha`, whatever its merge method. Containment by the GitHub compare API `compare/<sha>...<head>`: status "ahead"
 * or "identical" means `sha` is an ancestor of the head; no local fetch needed.
 * @param {(a: string[]) => string} gh @param {string} repo @param {WaysOfWorking} w @param {string} sha
 * @param {"open" | "merged"} state */
function promotionOf(gh, repo, w, sha, state) {
  const list = ["--limit", "20", "--json", "number,headRefOid,mergeCommit"];
  const head = ["--base", w.main, "--head", w.develop ?? ""];
  const found = rows(gh(["pr", "list", "-R", repo, "--state", state, ...head, ...list]));
  for (const p of found.sort((a, b) => Number(b.number) - Number(a.number))) {
    const cmp = `repos/${repo}/compare/${sha}...${p.headRefOid ?? ""}`;
    const status = gh(["api", cmp, "--jq", ".status"]).trim();
    if (status === "ahead" || status === "identical")
      return { number: Number(p.number), mergeCommit: p.mergeCommit?.oid ?? "" };
  }
  return null;
}

/** The newest commit on main whose subject cites (#N): main's commits page by page, newest
 * first, until one cites or history ends (bounded by the check's deadline, which throws).
 * @param {(a: string[]) => string} gh @param {string} repo the CODE repo @param {string} main
 * @param {string} n @param {VerbRepos["form"]} form */
function mainCommitOf(gh, repo, main, n, form) {
  const PER_PAGE = 100;
  for (let page = 1; ; page++) {
    const q = `sha=${encodeURIComponent(main)}&per_page=${PER_PAGE}&page=${page}`;
    const list = rows(gh(["api", `repos/${repo}/commits?${q}`]));
    const hit = list.find((c) =>
      citedIssues([{ subject: (c.commit?.message ?? "").split("\n")[0] ?? "" }], form).includes(n),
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
 * @param {typeof run} exec */
const defaultConfig = (exec) => (/** @type {string} */ dir, /** @type {Slice} */ slice) =>
  projectConfig(dir, { run: sliced(exec, slice) })?.cfg ?? null;

/** The PR side: the citing PR, its leftovers past a merge stop, the promotion PR (develop: the
 * open one at pr-main, the merged one at a stop that lands on main; no read before pr-main).
 * @param {PublishFacts} f @param {{ gh: (a: string[]) => string, git: (a: string[]) => string }} io (deadline-wrapped)
 * @param {string} repo @param {WaysOfWorking} ways @param {string} target @param {StopId} stop */
function gatherPr(f, io, repo, ways, target, stop) {
  const e = f.errors;
  f.pr = attempt(
    e,
    `the pull requests citing ${issueName(f.issue, f.form)}`,
    () => citingPr(io.gh, repo, f.issue, target, f.form ?? "hash"),
    null,
  );
  const pr = f.pr;
  if (!pr?.merged || !stopAllows(stop, "merge", ways)) return;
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
  const onMain = landsOnMain(stop, ways);
  if (!onMain) f.note = KEPT;
  if (!stopAllows(stop, "pr-main", ways)) return;
  const state = onMain ? "merged" : "open";
  f.promotion = attempt(
    e,
    `the ${onMain ? "" : "open "}${ways.develop} → ${ways.main} pull requests`,
    () => promotionOf(io.gh, repo, ways, pr.mergeCommit, state),
    null,
  );
}

/** None set in `.issuekit.json`: the workflows of the code repo that deploy on push to main, as
 * setup finds them; exactly one is used, by its bare file name (#138). Sets `deployFound`.
 * @param {PublishFacts} f @param {(dir: string) => import("../../../lib/deploy-workflows.js").WorkflowFile[]} list
 * @param {string} codeDir */
function findDeployWorkflow(f, list, codeDir) {
  if (f.deployWorkflow || f.errors.length) return;
  const main = f.ways?.main ?? "";
  const read = () => deploysOnPush(list(codeDir), main);
  const found = attempt(f.errors, `the workflows of ${codeDir}`, read, []);
  f.deployFound = found;
  if (found.length === 1) f.deployWorkflow = found[0] ?? "";
}

/** What the stop expects is read, nothing more (#151): no stop, or one before the push, reads
 * nothing; push on a PR way no pull request; push-to-main the newest main commit citing (#N).
 * @param {PublishFacts} f @param {{ gh: (a: string[]) => string, git: (a: string[]) => string }} io (deadline-wrapped)
 * @param {VerbRepos} repos @param {WaysOfWorking} ways */
function gatherToStop(f, io, repos, ways) {
  const stop = publishStop(f.howFar, ways);
  if (!stop || !stopAllows(stop, "push", ways)) return;
  const target = prTargetOf(ways);
  if (!target) {
    const read = () => mainCommitOf(io.gh, repos.code, ways.main, f.issue, repos.form);
    f.mainCommit = attempt(f.errors, `the commits on ${ways.main}`, read, null);
  } else if (stopAllows(stop, "pr", ways)) gatherPr(f, io, repos.code, ways, target, stop);
}

/**
 * Read the facts publishReady needs for issue `issue` of the project at `projectDir`. The way of
 * working is read at `projectDir`; the repo, the deploy workflow and the local git leftovers in
 * its code folder (`codeFolder`: the only child of a one-child workspace parent, else the folder).
 * @param {string | number} issue @param {string} projectDir @param {PublishDeps} [deps]
 * @returns {PublishFacts}
 */
export function gatherPublishFacts(issue, projectDir, deps = {}) {
  const n = String(issue).replace(/^#/, "");
  const { wrap } = budgetOf(deps.now ?? Date.now);
  const exec = deps.run ?? run;
  let codeDir = projectDir; // set by the repo read below, before any git runs
  const localGit = (/** @type {string[]} */ a, /** @type {Slice} */ s) => timed(exec, "git", codeDir)(a, s); // prettier-ignore
  const io = { gh: wrap(deps.gh ?? timed(exec, "gh")), git: wrap(deps.git ?? localGit) };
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
  const repos = attempt(
    e,
    `the GitHub repo of ${projectDir}`,
    () => {
      codeDir = codeFolder(projectDir);
      return reposOf(wrap(deps.repo ?? defaultRepo(exec))(codeDir));
    },
    null,
  );
  if (!ways || !repos) return f;
  const repo = repos.code;
  f.ways = ways;
  readIssue(f, io.gh, repos);
  gatherToStop(f, io, repos, ways);
  if (!wantsRun(f) || ways.goLive !== "ci") return f;
  f.deployWorkflow = attempt(
    e,
    "the deploy workflow",
    () => wrap(deps.config ?? defaultConfig(exec))(codeDir)?.deployWorkflow ?? "",
    "",
  );
  findDeployWorkflow(f, wrap(deps.workflows ?? projectWorkflows), codeDir);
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
