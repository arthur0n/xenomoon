// The Publish → Waiting for the proof check (#131): may an issue leave Publish? `publishReady`
// is pure: facts in, `{ ready }` or the plain list of what is missing out (the MOVE_CHECKS shape
// of flow-task.js). `gatherPublishFacts` reads those facts, every read synchronous with a
// timeout so the synchronous board move can call it; a read that fails becomes a
// "cannot read …" line, never a pass (fail closed). Nothing is stored: each move reads again.
// It must not import ui/server/core/config.js (flow-task.js loads in a hook process).
import { existsSync } from "node:fs";
import { readHowFar } from "../../cli/how-far.js";
import { citingPr, issueName, json, landedAt, landingCommit, mainCommitOf, prTargetOf, promotionOf } from "../../cli/issue-landing.js"; // prettier-ignore
import { run, codeFolder, configuredRepo, projectConfig, projectGithub } from "../../cli/issuekit-lib.js"; // prettier-ignore
import { READ_TIMEOUT_MS } from "../../cli/ci-run.js";
import { issueDeployed } from "../../cli/deployed.js";
import { readWaysOfWorking } from "../../../lib/ways-of-working.js";
import { STOP_IDS, landingPoint, routeStop, stopAllows, stopLandsOnMain } from "../../../lib/stop-points.js"; // prettier-ignore
import { homeChild, homeOfKey, issueRefForm, renderIssueRef } from "../../../lib/github-context.js"; // prettier-ignore
import { deploysOnPush, projectWorkflows } from "../../../lib/deploy-workflows.js";
import { loadWorkspace } from "../../../lib/workspace.js";
import { issueLabel, parseIssueRef } from "../../../lib/issue-ref.js";
import { emptyFacts, gatherRepos, named, reposLanding, reposReady } from "./publish-check.repos.js";
import { issueHome } from "./publish-check.home.js";

/** @typedef {import("../../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("../../cli/issuekit-lib.js").VerbRepos} VerbRepos */
/** @typedef {import("../../cli/how-far.js").HowFar} HowFar */
/** @typedef {import("../../cli/deployed.js").IssueDeployVerdict} IssueDeployVerdict */
/** @typedef {import("../../../lib/stop-points.js").StopId} StopId */
/** @typedef {import("../../cli/issue-landing.js").CitingPr} CitingPr */

export { landingCommit, prTargetOf };

/** Milliseconds ALL reads of one check may take together (one read alone: READ_TIMEOUT_MS of
 * ci-run.js). Each read gets min(READ_TIMEOUT_MS, time left); past it no read starts and the
 * check refuses with "GitHub did not answer within <n> s", so a move never holds the server long. */
export const CHECK_DEADLINE_MS = 30_000;

/**
 * Everything the check reads. `errors`: "cannot read …" lines (any one refuses the move).
 * `pr`: the newest PR citing #N into the target (closed unmerged ones ignored), null when none.
 * `promotion`: under pr-into-develop, the develop → main PR whose head contains the develop merge
 * commit: an open one at pr-main, a merged one at the route's last point (#151). `mainCommit`: under push-to-main, the newest commit on main whose
 * subject cites (#N). `run`: whether the landing commit is deployed, the shared verdict of
 * deployed.js (#201: a deploy of a later commit counts; a green run with its deploy jobs skipped
 * does not); null when not read.
 * `deployWorkflow`: the workflow whose run is read; `deployFound`: set only when `.issuekit.json`
 * names none, the workflows of the code folder that deploy on push to main (one is then used, #138).
 * `branchLeft` / `worktrees`: local leftovers of the PR's head branch in the project folder
 * that may hold unmerged work (leftovers); `dropped` names the ones that hold none (#320).
 * @typedef {{ issue: string, errors: string[], howFar: HowFar, ways: WaysOfWorking | null,
 *   pr: CitingPr | null, promotion: { number: number, mergeCommit: string } | null,
 *   mainCommit: string | null, deployWorkflow: string, deployFound?: string[], run: IssueDeployVerdict | null,
 *   branchLeft: boolean, worktrees: string[], dropped?: string, note?: string, form?: VerbRepos["form"],
 *   repos?: import("./publish-check.repos.js").RepoFacts[], inHome?: boolean }} PublishFacts */
// `inHome` (#283): the repo read is the issue's home, where `(#N)` and `fix/N-…` name `x#N` too.
// `form`: how the project cites an issue (#140); omitted = "hash" (`#N` / `(#N)`).
// `repos` (#198): at a workspace of 2+ repos, one entry per child (publish-check.repos.js).

/** `note`: on a pass, the deploy workflow the check found itself (#138).
 * @typedef {{ ready: true, note?: string } | { ready: false, missing: string }} Readiness */

const KEPT = "kept until it reaches main";

/** @param {string} sha */
const sha7 = (sha) => sha.slice(0, 7);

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

/** The missing line of the landing commit's deploy, "" when it is deployed.
 * @param {IssueDeployVerdict | null} r @param {string} sha */
function runMissing(r, sha) {
  if (r?.state === "deployed") return "";
  if (r?.state === "waiting" && r.url)
    return `the deploy run of ${sha7(sha)} is still running: ${r.url} — watch it until it ends, then ask for the move again`;
  if (r?.state === "failed")
    return `the deploy run of ${sha7(r.sha)} failed at ${r.failedJob}: ${r.url}`;
  if (r?.state === "undecided") return `cannot read the deploy of ${sha7(sha)}: ${r.detail}`;
  return `no deploy run for ${sha7(sha)} yet`;
}

/** "go live" (`live`, the last point of a goLive-ci route, #201) is the one value that asks for
 * the deploy run: a stop id that lands on main checks the landing only (#151).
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
      return [`no commit on ${w.main} cites ${renderIssueRef(f.issue, f.form ?? "hash")}`];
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
 * past the route's end reads as its landing point (the legacy "pull request opened" / "merged"
 * under push-to-main read as the push to main). Null: no line, or one that cannot be read.
 * @param {HowFar} howFar @param {WaysOfWorking} ways @returns {StopId | null} */
export function publishStop(howFar, ways) {
  const at = routeStop(howFar, ways);
  if (at || !STOP_IDS.includes(/** @type {StopId} */ (howFar))) return at;
  return landingPoint(ways);
}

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
  // Lands on main (#151): Publish also needs the landing commit, the head branch and worktree gone.
  if (stopLandsOnMain(stop, w)) return [...leftoverMissing(f), ...liveMissing(f, w)];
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
export const landingOf = (f) => {
  if (f.repos) return reposLanding(f.repos); // #198: every repo that takes part landed
  return (f.ways?.way === "push-to-main" ? f.mainCommit : f.pr?.merged) ? "merged" : undefined;
};

/**
 * May the issue leave Publish for Waiting for the proof? Pure.
 * @param {PublishFacts} f @returns {Readiness}
 */
export function publishReady(f) {
  if (f.repos) return reposReady(f, publishReady); // #198: every repo that takes part
  const w = f.ways;
  const stop = w ? publishStop(f.howFar, w) : null;
  const missing = f.errors.length ? f.errors : stopMissing(f, w, stop);
  if (missing.length) return { ready: false, missing: missing.join("; ") };
  const note = w?.goLive === "ci" && wantsRun(f) ? foundNote(f) : "";
  return note ? { ready: true, note } : { ready: true };
}

/**
 * The board move's answer (#155): publishReady, and on a pass what the facts show landed
 * (landingOf), which the move records on the flow state, and the leftovers it let pass (droppedOf),
 * which the move keeps in the task's note (flow-task.landing.js).
 * @param {PublishFacts} f @returns {Readiness | { ready: true, note?: string, landing?: "merged", dropped?: string }}
 */
export function publishVerdict(f) {
  const r = publishReady(f);
  if (!r.ready) return r;
  const landing = landingOf(f);
  const dropped = droppedOf(f);
  return { ...r, ...(landing ? { landing } : {}), ...(dropped ? { dropped } : {}) };
}

/** The leftovers that hold no work outside the merged pull request, "" when none; at a workspace each
 * named for its child. @param {PublishFacts} f @returns {string} */
export const droppedOf = (f) =>
  f.repos
    ? f.repos.flatMap((r) => (r.facts.dropped ? [named(r.child, r.facts.dropped)] : [])).join("; ")
    : (f.dropped ?? "");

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
 * `workspace`: the workspace manifest of the project folder (#198; default `loadWorkspace`); git
 * gets the folder it runs in as its third argument. `citing` (#221, the adopted Publish): the pull
 * requests the citing pull request is chosen from, instead of gh's listing of those citing the issue.
 * @typedef {{ gh?: (args: string[], slice: Slice) => string,
 *   citing?: () => import("../../cli/issue-landing.js").GhRow[],
 *   git?: (args: string[], slice: Slice, dir: string) => string,
 *   workspace?: (dir: string) => { repos: { name: string, dir: string }[] } | null,
 *   ways?: (dir: string, slice: Slice) => WaysOfWorking | null,
 *   config?: (dir: string, slice: Slice) => { deployWorkflow?: string, deployJobs?: string[] } | null,
 *   workflows?: (dir: string, slice: Slice) => import("../../../lib/deploy-workflows.js").WorkflowFile[],
 *   repo?: (dir: string, slice: Slice) => string | VerbRepos, now?: () => number,
 *   run?: typeof run, inHome?: boolean }} PublishDeps */
// `inHome` (#283): set by the check itself for the home child it reads (PublishFacts `inHome`).

/** One check's deadline. `wrap` makes a reader refuse to start past it, and turns any failure
 * past it into "GitHub did not answer within <n> s — ask for the move again". Also the one budget
 * of `issuekit record`'s reopen of a failed proof (#232, issuekit-record.proof.js).
 * @param {() => number} now */
export function budgetOf(now) {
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

/** The repos of the project at `projectDir` and its code folder, read as the check reads them
 * (`codeFolder`, then `deps.repo` or defaultRepo); `repos` null when one is empty. The early close
 * reads its issues repo through issueStateOf (#215). Throws when a read fails.
 * @param {string} projectDir @param {PublishDeps} deps @param {ReturnType<typeof budgetOf>["wrap"]} wrap
 * @returns {{ codeDir: string, repos: VerbRepos | null }} */
function projectRepos(projectDir, deps, wrap) {
  const codeDir = codeFolder(projectDir);
  return { codeDir, repos: reposOf(wrap(deps.repo ?? defaultRepo(deps.run ?? run))(codeDir)) };
}

/** The ISSUES repo of the folder `dir` (#215): the settings' `github.issuesRepo` when set, read
 * without a code repo (a workspace parent that is no git repo has none), else defaultRepo's.
 * @param {typeof run} exec @returns {(dir: string, slice: Slice) => string} */
const defaultIssues = (exec) => (dir, slice) =>
  projectGithub(dir, projectConfig(dir, { run: sliced(exec, slice) }))?.issuesRepo ??
  reposOf(defaultRepo(exec)(dir, slice))?.issues ??
  "";

/** The state of issue `issue` on the ISSUES repo of the project at `projectDir` (#215): `gh issue
 * view N -R <issues repo> --json state` ("OPEN", "CLOSED"), the repo read as the Publish check
 * reads it, except that a configured issues repo needs no code repo (defaultIssues), under one
 * check deadline. Throws when a read fails or no repo is known. `opts.body` (#219): the same call
 * asks for `state,body` and the result carries `body` too. A repo key `x#12` (#265) is read at its
 * home (homeOfKey, the `repo` returned) by its number.
 * @param {string | number} issue @param {string} projectDir @param {PublishDeps} [deps]
 * @param {{ body?: boolean }} [opts] @returns {{ repo: string, state: string, body?: unknown }} */
export function issueStateOf(issue, projectDir, deps = {}, opts = {}) {
  const { wrap } = budgetOf(deps.now ?? Date.now);
  const { repo, gh } = issuesGh(projectDir, deps, wrap, issue);
  const n = parseIssueRef(issue)?.number ?? String(issue).replace(/^#/, "");
  const fields = opts.body ? "state,body" : "state";
  const read = /** @type {{ state?: unknown, body?: unknown } | null} */ (
    json(gh(["issue", "view", n, "-R", repo, "--json", fields]))
  );
  const state = typeof read?.state === "string" ? read.state : "";
  return opts.body ? { repo, state, body: read?.body } : { repo, state };
}

/** The ISSUES repo of the project at `projectDir` (issueStateOf's) and gh, both under `wrap`; for a
 * repo key `issue`, its home. Throws when a read fails or no repo is known. @param {string} projectDir
 * @param {PublishDeps} deps @param {ReturnType<typeof budgetOf>["wrap"]} wrap @param {string | number} [issue]
 * @returns {{ repo: string, gh: (a: string[]) => string }} */
function issuesGh(projectDir, deps, wrap, issue = "") {
  const gh = wrap(deps.gh ?? timed(deps.run ?? run, "gh"));
  const ref = parseIssueRef(issue);
  if (ref && !ref.repo) homeChild(issue, projectDir); // #283: no home where repos keep own lists: THROWS
  if (ref?.repo) {
    const home = homeOfKey(issue, projectDir);
    if (!home) throw new Error(`issue ${issueLabel(issue)} names a repo with no GitHub issue list in ${projectDir}`); // prettier-ignore
    return { repo: home, gh };
  }
  const codeDir = codeFolder(projectDir);
  const repo = deps.repo
    ? reposOf(wrap(deps.repo)(codeDir))?.issues
    : wrap(defaultIssues(deps.run ?? run))(codeDir);
  if (!repo) throw new Error(`no GitHub repo is known for ${projectDir}`);
  return { repo, gh };
}

/** Whether the folder `dir` has a GitHub repo at all (#232): one in its settings or
 * `.issuekit.json`, or a git remote. A missing folder, or one that is no git repo, has no remote;
 * any other git failure throws. @param {typeof run} exec @returns {(dir: string, slice: Slice) => boolean} */
const hasGithubRepo = (exec) => (dir, slice) => {
  if (!existsSync(dir)) return false;
  const c = projectConfig(dir, { run: sliced(exec, slice) });
  if (projectGithub(dir, c)?.issuesRepo || configuredRepo(dir, c)) return true;
  const r = exec("git", ["remote"], { cwd: dir, allowFail: true, timeout: slice() });
  if (r.status === 0) return r.out.trim() !== "";
  if (/not a git repository/.test(r.err)) return false;
  throw new Error(`the git remotes of ${dir} cannot be read: ${r.err || `git exited ${r.status}`}`);
};

/**
 * One move's reader of the issue on GitHub (#232): the ISSUES repo as issueStateOf reads it and gh,
 * every call of the move under ONE CHECK_DEADLINE_MS budget (budgetOf). Null when the project has no
 * GitHub repo (none in its settings or `.issuekit.json`, no git remote; an injected `deps.repo`
 * always names one). Throws when a read fails. `issue` (#265): a repo key `x#12` is read at its
 * home (issuesGh), always known; `number` is what gh gets (12; a bare number as given).
 * @param {string} projectDir @param {PublishDeps} [deps] @param {string | number} [issue]
 * @returns {{ repo: string, number: string, gh: (a: string[]) => string } | null} */
export function issuesReader(projectDir, deps = {}, issue = "") {
  const { wrap } = budgetOf(deps.now ?? Date.now);
  const ref = parseIssueRef(issue);
  const known =
    deps.repo || ref?.repo ? true : wrap(hasGithubRepo(deps.run ?? run))(codeFolder(projectDir));
  if (!known) return null;
  const number = ref?.repo ? ref.number : String(issue);
  return { ...issuesGh(projectDir, deps, wrap, issue), number };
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

/** Local branch and worktrees of `head` in the project folder that may hold work the pull request
 * merged at `merged` does not (#320): a branch inside that commit, and its worktree with no changed
 * or untracked file, hold up nothing: they are only named, in `dropped`.
 * @param {(a: string[]) => string} git @param {string} head @param {string} merged */
function leftovers(git, head, merged) {
  const ref = `refs/heads/${head}`;
  const proven = (/** @type {() => boolean} */ read) => {
    try {
      return read();
    } catch {
      return false;
    }
  };
  const there = git(["branch", "--list", head]).trim() !== "";
  // exits 1, so throws, when the branch has a commit outside `merged`
  const inside = there && !!merged && proven(() => (git(["merge-base", "--is-ancestor", ref, merged]), true)); // prettier-ignore
  const all = git(["worktree", "list", "--porcelain"])
    .split(/\n\s*\n/)
    .filter((b) => b.split("\n").includes(`branch ${ref}`))
    .map((b) => (b.split("\n")[0] ?? "").replace(/^worktree /, ""));
  const worktrees = all.filter((p) => !inside || !proven(() => !git(["-C", p, "status", "--porcelain", "--untracked-files=all"]).trim())); // prettier-ignore
  const passed = all.filter((p) => !worktrees.includes(p)).map((p) => `worktree ${p}`);
  if (inside) passed.push(`local branch ${head}`);
  return { branchLeft: there && !inside, worktrees, dropped: passed.join("; ") };
}

/** The deploy workflow of the project's `.issuekit.json` (where `issuekit deploy-check` reads it).
 * @param {typeof run} exec */
const defaultConfig = (exec) => (/** @type {string} */ dir, /** @type {Slice} */ slice) =>
  projectConfig(dir, { run: sliced(exec, slice) })?.cfg ?? null;

/** The readers of one repo's gather: gh and git deadline-wrapped, `citing` as PublishDeps has it.
 * @typedef {{ gh: (a: string[]) => string, git: (a: string[]) => string,
 *   citing?: PublishDeps["citing"] }} GatherIo */

/** The PR side: the citing PR, its leftovers past a merge stop, the promotion PR (develop: the
 * open one at pr-main, the merged one at a stop that lands on main; no read before pr-main).
 * @param {PublishFacts} f @param {GatherIo} io (deadline-wrapped)
 * @param {string} repo @param {WaysOfWorking} ways @param {string} target @param {StopId} stop */
function gatherPr(f, io, repo, ways, target, stop) {
  const e = f.errors;
  f.pr = attempt(
    e,
    `the pull requests citing ${issueName(f.issue, f.form)}`,
    () => citingPr(io.gh, repo, f.issue, target, f.form ?? "hash", io.citing?.(), f),
    null,
  );
  const pr = f.pr;
  if (!pr?.merged || !stopAllows(stop, "merge", ways)) return;
  const none = { branchLeft: false, worktrees: [], dropped: "" };
  const { dropped, ...left } = attempt(
    e,
    `the local branch and worktrees of ${pr.headRefName}`,
    () => leftovers(io.git, pr.headRefName, pr.headRefOid),
    none,
  );
  Object.assign(f, left);
  const onMain = stopLandsOnMain(stop, ways);
  if (dropped && onMain) f.dropped = dropped; // before main they are kept on purpose
  if (ways.way !== "pr-into-develop") return;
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
 * @param {PublishFacts} f @param {GatherIo} io (deadline-wrapped)
 * @param {VerbRepos} repos @param {WaysOfWorking} ways */
function gatherToStop(f, io, repos, ways) {
  const stop = publishStop(f.howFar, ways);
  if (!stop || !stopAllows(stop, "push", ways)) return;
  const target = prTargetOf(ways);
  if (!target) {
    const read = () => mainCommitOf(io.gh, repos.code, ways.main, f.issue, repos.form, f);
    f.mainCommit = attempt(f.errors, `the commits on ${ways.main}`, read, null);
  } else if (stopAllows(stop, "pr", ways)) gatherPr(f, io, repos.code, ways, target, stop);
}

/** git in `dir` (read when it runs): the injected one with the folder, else the timed runner.
 * @param {PublishDeps} deps @param {typeof run} exec @param {() => string} dir */
const gitIn = (deps, exec, dir) => (/** @type {string[]} */ a, /** @type {Slice} */ s) =>
  deps.git ? deps.git(a, s, dir()) : timed(exec, "git", dir())(a, s);

/**
 * Read the facts publishReady needs for issue `issue` of the project at `projectDir`. The way of
 * working is read at `projectDir`; the repo, the deploy workflow and the local git leftovers in
 * its code folder (`codeFolder`: the only child of a one-child workspace parent, else the folder).
 * At a workspace of 2+ repos (#198) each child is read so, in its own folder, with the parent's
 * way of working when it has none (publish-check.repos.js); one deadline for all reads.
 * @param {string | number} issue @param {string} projectDir @param {PublishDeps} [deps]
 * @returns {PublishFacts}
 */
export function gatherPublishFacts(issue, projectDir, deps = {}) {
  const n = String(issue).replace(/^#/, "");
  const { wrap } = budgetOf(deps.now ?? Date.now);
  const f = emptyFacts(n);
  const read = () => (deps.workspace ?? loadWorkspace)(projectDir);
  const ws = attempt(f.errors, `the workspace of ${projectDir}`, read, null);
  if (f.errors.length) return f;
  if (!ws || ws.repos.length < 2) return gatherIn(n, projectDir, null, deps, wrap);
  const exec = deps.run ?? run;
  const kid = { ...deps, repo: onceEach(deps.repo ?? defaultRepo(exec)) };
  const childRepos = (/** @type {string} */ dir) => {
    const r = projectRepos(dir, kid, wrap).repos;
    if (!r) throw new Error(`no GitHub repo is known for ${dir}`);
    return r;
  };
  // #265: the issue and How far are read ONCE, at the issue's home list.
  const home = issueHome(n, ws.repos, childRepos, wrap(deps.gh ?? timed(exec, "gh")));
  if (!home.ok) return { ...f, errors: [home.error], repos: [] };
  const howFar = attempt(f.errors, `How far of ${issueLabel(n)}`, () => readHowFar(home.home.body), "none"); // prettier-ignore
  // #283: where the repos keep their own lists, only the home child is read, as the home (inHome).
  const { child } = home.home;
  const kids = child ? ws.repos.filter((r) => r.name.toLowerCase() === child) : ws.repos;
  const at = child ? { ...kid, inHome: true } : kid;
  const one = (/** @type {string} */ dir) => gatherIn(n, dir, projectDir, at, wrap, howFar);
  const git = (/** @type {string} */ dir) => wrap(gitIn(deps, exec, () => dir));
  return gatherRepos(n, kids, { one, git, landed: landingOf }, howFar);
}

/** A `repo` reader that reads each folder once per check (the home and the child's facts both
 * ask). @param {(dir: string, slice: Slice) => string | VerbRepos} read
 * @returns {(dir: string, slice: Slice) => string | VerbRepos} */
function onceEach(read) {
  /** @type {Map<string, string | VerbRepos>} */ const seen = new Map();
  return (dir, slice) => {
    const known = seen.get(dir);
    if (known !== undefined) return known;
    const r = read(dir, slice);
    seen.set(dir, r);
    return r;
  };
}

/** One repo's facts read in `projectDir`; its way of working, when it has none, at `parentDir`.
 * `howFar` (#265, a child of a workspace): read once at the issue's home, so this repo gives only
 * pull-request, main-commit and git facts and its own issue list is not read.
 * @param {string} n @param {string} projectDir @param {string | null} parentDir
 * @param {PublishDeps} deps @param {ReturnType<typeof budgetOf>["wrap"]} wrap
 * @param {HowFar} [howFar] @returns {PublishFacts} */
function gatherIn(n, projectDir, parentDir, deps, wrap, howFar) {
  const exec = deps.run ?? run;
  let codeDir = projectDir; // set by the repo read below, before any git runs
  const io = {
    gh: wrap(deps.gh ?? timed(exec, "gh")),
    git: wrap(gitIn(deps, exec, () => codeDir)),
    citing: deps.citing,
  };
  const f = emptyFacts(n, deps.inHome);
  const e = f.errors;
  const readWays = wrap(deps.ways ?? readWaysOfWorking);
  const ways = attempt(
    e,
    "the way of working",
    () => readWays(projectDir) ?? (parentDir ? readWays(parentDir) : null),
    null,
  );
  const repos = attempt(
    e,
    `the GitHub repo of ${projectDir}`,
    () => {
      const read = projectRepos(projectDir, deps, wrap);
      codeDir = read.codeDir;
      return read.repos;
    },
    null,
  );
  if (!ways || !repos) return f;
  const repo = repos.code;
  f.ways = ways;
  if (howFar === undefined) readIssue(f, io.gh, repos);
  else {
    if (repos.form !== "hash") f.form = repos.form;
    f.howFar = howFar;
  }
  gatherToStop(f, io, repos, ways);
  if (!wantsRun(f) || ways.goLive !== "ci") return f;
  const cfg = attempt(e, "the deploy workflow", () => wrap(deps.config ?? defaultConfig(exec))(codeDir), null); // prettier-ignore
  f.deployWorkflow = cfg?.deployWorkflow ?? "";
  findDeployWorkflow(f, wrap(deps.workflows ?? projectWorkflows), codeDir);
  const sha = landingCommit(f);
  if (sha && f.deployWorkflow)
    f.run = attempt(
      e,
      `the deploy of ${sha7(sha)}`,
      () => issueDeployed({ repo, workflow: f.deployWorkflow, branch: ways.main, landing: sha, landedAt: landedAt(f), deployJobs: cfg?.deployJobs }, { gh: io.gh }), // prettier-ignore
      null,
    );
  return f;
}
