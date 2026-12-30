// Work built outside the hub lands on main (#191): the git evidence of an issue's landing, per
// repository of the project (one set of steps: the store's move into Proof runs it synchronously,
// the sweep without blocking), and the sweep that moves each landed flow task to Proof. git is injected.
import { execFile, spawnSync } from "node:child_process";
import { readBuildOutside } from "../../../lib/project-settings.js";
import { citedHas, homeChild, issueRefForm, resolveGithubContext } from "../../../lib/github-context.js"; // prettier-ignore
import { githubSlug, loadWorkspace } from "../../../lib/workspace.js";
import { isOpenFlow } from "../../../lib/flow-key.js";
import { issueLabel, parseIssueRef } from "../../../lib/issue-ref.js";
import { findConfig } from "../../cli/issuekit-lib.js";
import { citedIssues } from "../../cli/issuekit-push.js";
import { markBaseSteps } from "../../cli/base-repo.js";
import { newestFailedProof } from "../../cli/issue-reopen.js";
import { OUTSIDE_SOURCES, commitLands, landFloor, needsBuildOutside, outsideList, outsideRecord, skippedOf } from "./flow-task.outside.js"; // prettier-ignore
import { allReposSteps } from "./outside-landing.repos.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").OutsideLanding} OutsideLanding */
/** @typedef {import("./flow-task.outside.js").OutsideCheck} OutsideCheck */
/** @typedef {{ status: number | null, out: string }} GitResult */
/** One git call in `repo`: exit status and stdout. @typedef {(repo: string, args: string[]) => GitResult} Git */
/** @typedef {(repo: string, args: string[]) => Promise<GitResult>} AsyncGit */
/** One call in `repo`: git, or gh when `gh` is set (#198). @typedef {{ repo: string, args: string[], gh?: boolean }} GitCall */
/** @template T @typedef {Generator<GitCall, T, GitResult>} GitSteps */
/** @typedef {(issue: string, state: FlowState) => Promise<ReturnType<OutsideCheck>>} AsyncOutsideCheck */
/** `home`: the issue's home child where the repos keep their own lists, null elsewhere; THROWS
 * (homeNotKnown) for a bare number there (#283).
 * @typedef {{ repos: () => string[], home: (issue: string) => { dir: string } | null, formOf?: (repo: string) => RefForm, codeOf?: (repo: string) => string | null, fetched?: Map<string, boolean> }} EvidenceDeps */
/** @typedef {"hash" | "words"} RefForm */

/** The most one git call may take (a fetch over the network included). */
export const GIT_TIMEOUT_MS = 20_000;

/** The options of both git runners, so the explicit move and the sweep read the same answer. */
const gitOptions = () => ({
  encoding: /** @type {const} */ ("utf8"),
  timeout: GIT_TIMEOUT_MS,
  maxBuffer: 16 * 1024 * 1024,
  env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
});

/** @type {Git} */
export const realGit = (repo, args) => {
  const r = spawnSync("git", ["-C", repo, ...args], gitOptions());
  return { status: r.error ? null : r.status, out: r.stdout ?? "" };
};

/** The same git call, not blocking: execFile (no shell) with the same options. @type {AsyncGit} */
export const realGitAsync = (repo, args) =>
  new Promise((resolve) => {
    execFile("git", ["-C", repo, ...args], gitOptions(), (err, stdout) => {
      const code = err ? Reflect.get(err, "code") : 0;
      resolve({ status: typeof code === "number" ? code : null, out: stdout ?? "" });
    });
  });

/** One gh call in `repo` (#198), as realGit. @type {Git} */
export const realGh = (repo, args) => {
  const r = spawnSync("gh", args, { ...gitOptions(), cwd: repo });
  return { status: r.error ? null : r.status, out: r.stdout ?? "" };
};

/** The same gh call, not blocking. @type {AsyncGit} */
export const realGhAsync = (repo, args) =>
  new Promise((resolve) => {
    execFile("gh", args, { ...gitOptions(), cwd: repo }, (err, stdout) => {
      const code = err ? Reflect.get(err, "code") : 0;
      resolve({ status: typeof code === "number" ? code : null, out: stdout ?? "" });
    });
  });

/** The project's code repositories: the workspace's repos, else the project folder itself (never a
 * workspace root with several repos). THROWS on a broken workspace manifest.
 * @param {string} projectDir @returns {string[]} */
export function landingRepos(projectDir) {
  const ws = loadWorkspace(projectDir);
  return ws ? ws.repos.map((r) => r.dir) : [projectDir];
}

/** The evidence reads are written once, as steps that yield each git call; `runSync` (an explicit
 * move, one issue) and `runAsync` (the sweep) answer them. A git call that throws reads as failed.
 * A step with `gh` set goes to `gh`.
 * @template T @param {GitSteps<T>} steps @param {Git} git @param {Git} [gh] @returns {T} */
export function runSync(steps, git, gh = realGh) {
  let r = steps.next();
  while (!r.done) {
    const { repo, args } = r.value;
    const tool = r.value.gh ? gh : git;
    r = steps.next(callSafe(() => tool(repo, args)));
  }
  return r.value;
}

/** @template T @param {GitSteps<T>} steps @param {AsyncGit} git @param {AsyncGit} [gh]
 * @returns {Promise<T>} */
export async function runAsync(steps, git, gh = realGhAsync) {
  let r = steps.next();
  while (!r.done) {
    const { repo, args } = r.value;
    const tool = r.value.gh ? gh : git;
    r = steps.next(await tool(repo, args).catch(() => ({ status: null, out: "" })));
  }
  return r.value;
}

/** @param {() => GitResult} fn @returns {GitResult} */
function callSafe(fn) {
  try {
    return fn();
  } catch {
    return { status: null, out: "" };
  }
}

/** How the commits of `repo` cite an issue (issueRefForm of its GitHub context; the code repo from
 * `.issuekit.json`, the workspace manifest or the origin remote, read as a step). THROWS on broken
 * settings. @param {string} repo @returns {GitSteps<RefForm>} */
function* formSteps(repo) {
  return (yield* contextSteps(repo)).form;
}

/** The issue form, the GitHub code repo and the issues repo of `repo` (null when unknown), as
 * steps; `failed`: an origin read gave no answer at all (status null: a timeout), not "no origin".
 * THROWS on broken settings.
 * @param {string} repo @returns {GitSteps<{ form: RefForm, code: string | null, issues: string | null, failed: boolean }>} */
function* contextSteps(repo) {
  /** The origin slug of each folder the context asked for (null until read). @type {Map<string, string | null>} */
  const slugs = new Map();
  const context = () =>
    resolveGithubContext(repo, {
      config: findConfig,
      remoteRepo: (d) => (slugs.has(d) ? (slugs.get(d) ?? null) : (slugs.set(d, null), null)),
    });
  context();
  let failed = false;
  for (const d of [...slugs.keys()]) {
    const r = yield { repo: d, args: ["remote", "get-url", "origin"] };
    if (r.status === null) failed = true;
    slugs.set(d, r.status === 0 ? githubSlug(r.out) : null);
  }
  const ctx = context();
  return { form: issueRefForm(ctx), code: ctx.codeRepo, issues: ctx.issuesRepo, failed };
}

/** The form reader of `git` (synchronous). @param {Git} git @returns {(repo: string) => RefForm} */
export const defaultFormOf = (git) => (repo) => runSync(formSteps(repo), git);

/** The commits of `ref` (`name`, as the Proof turn says it) that land `issue` after `landAfter`,
 * or null when git failed. @param {string} repo @param {{ full: string, name: string }} ref
 * @param {string} issue @param {RefForm} form @param {string | undefined} landAfter
 * @param {boolean} inHome (#283) `repo` is the home of repo key `issue`: `(#N)` cites it too
 * @returns {GitSteps<Array<OutsideLanding & { time: string }> | null>} */
function* landingsOn(repo, ref, issue, form, landAfter, inHome) {
  // git searches the bare `#N` (or `issue N`) of the project's form, so `(#N, slice K)` and
  // `(#A, #N)` are found; the cite reader (citedIssues → issueKeysIn) then decides (#234). A repo
  // key (#265) is cited `(x#N)` in either form: the key itself is searched; in its home `#N`,
  // which finds both.
  const keyed = parseIssueRef(issue);
  const grep = `--grep=${keyed?.repo && !inHome ? keyed.key : `${form === "words" && !keyed?.repo ? "issue " : "#"}${keyed?.number ?? Number(issue)}`}`; // prettier-ignore
  const log = yield { repo, args: ["log", "-F", grep, "--format=%H%x09%cI%x09%s", ref.full, "--"] }; // prettier-ignore
  if (log.status !== 0) return null;
  const listed = log.out
    .split("\n")
    .map((line) => line.split("\t"))
    .filter(([sha]) => !!sha)
    .map(([sha = "", time = "", ...rest]) => ({ sha, time, subject: rest.join("\t") }));
  // A commit of the base repo never lands ours (#236); unreadable: a failed read.
  /** @type {Array<{ sha: string, time: string, subject: string, base?: boolean }>} */ let commits;
  try {
    commits = yield* markBaseSteps(repo, listed, [ref.full]);
  } catch {
    return null;
  }
  return commits
    .filter((c) =>
      commitLands(
        { cited: citedHas(citedIssues([c], form), issue, { inHome }) ? [issue] : [], time: c.time },
        issue,
        landAfter,
      ),
    ) // prettier-ignore
    .map((c) => ({ repo, ref: ref.name, sha: c.sha, time: c.time }));
}

/** The remote whose main branch is searched, or "": main's upstream remote when the upstream is
 * that remote's main; with an upstream on another branch, that remote only when its main is known
 * here (refs/remotes/<remote>/main). The other branch itself is never searched. With no upstream,
 * the remote named origin when there is one; else "" (local main only).
 * @param {string} repo @returns {GitSteps<string>} */
function* remoteMainOf(repo) {
  const up = yield { repo, args: ["for-each-ref", "--format=%(upstream:remotename)%09%(upstream:remoteref)", "refs/heads/main"] }; // prettier-ignore
  const [remote = "", merge = ""] = up.status === 0 ? up.out.trim().split("\t") : [];
  if (!remote) {
    const origin = yield { repo, args: ["remote", "get-url", "origin"] };
    return origin.status === 0 ? "origin" : "";
  }
  if (merge === "refs/heads/main") return remote;
  const known = yield { repo, args: ["rev-parse", "--verify", "--quiet", `refs/remotes/${remote}/main`] }; // prettier-ignore
  return known.status === 0 ? remote : "";
}

/** Fetch the remote's main (once per repo a round when `fetched` is given, a failure included),
 * then the landings of `issue` on refs/heads/main and refs/remotes/<remote>/main; null when a git
 * read failed. @param {EvidenceDeps} deps @param {string} repo @param {string} issue
 * @param {string | undefined} landAfter @param {boolean} [inHome]
 * @returns {GitSteps<Array<OutsideLanding & { time: string }> | null>} */
function* repoLandings(deps, repo, issue, landAfter, inHome = false) {
  const remote = yield* remoteMainOf(repo);
  if (remote) {
    let ok = deps.fetched?.get(repo);
    if (ok === undefined) {
      const spec = `+refs/heads/main:refs/remotes/${remote}/main`;
      ok = (yield { repo, args: ["fetch", "--quiet", "--", remote, spec] }).status === 0;
      deps.fetched?.set(repo, ok);
    }
    if (!ok) return null;
  }
  const form = deps.formOf ? deps.formOf(repo) : yield* formSteps(repo);
  const refs = [{ full: "refs/heads/main", name: "main" }];
  if (remote) refs.push({ full: `refs/remotes/${remote}/main`, name: `${remote}/main` });
  /** @type {Array<OutsideLanding & { time: string }>} */
  const all = [];
  for (const ref of refs) {
    const found = yield* landingsOn(repo, ref, issue, form, landAfter, inHome);
    if (!found) return null;
    all.push(...found);
  }
  return all;
}

/** The per-repo reads of the 2+-repo check (outside-landing.repos.js), and of the home (#283).
 * @param {EvidenceDeps} deps @param {string} issue @param {string | undefined} landAfter
 * @param {boolean} [inHome]
 * @returns {import("./outside-landing.repos.js").RepoReads} */
const repoReads = (deps, issue, landAfter, inHome = false) => ({
  landings: (repo) => repoLandings(deps, repo, issue, landAfter, inHome),
  codeOf: function* (repo) {
    if (!deps.codeOf) return yield* contextSteps(repo);
    const form = deps.formOf ? deps.formOf(repo) : yield* formSteps(repo);
    return { form, code: deps.codeOf(repo) };
  },
});

/** A landing found over the repos: the commit(s) and the time of the landed commit (the oldest
 * of the landed repos' when 2+ landed).
 * @typedef {{ ready: true, outside: import("./flow-task.outside.js").OutsideRecord, time: string } | { ready: false, missing: string }} Landed */

/** The landings of one issue over `repos` after `floor`, as steps: the newest landing passes;
 * none, or a failed read, is not ready.
 * @param {EvidenceDeps} deps @param {string} issue @param {string[]} repos @param {boolean} inHome
 * @param {string | undefined} floor @returns {GitSteps<Landed>} */
function* landedSteps(deps, issue, repos, inHome, floor) {
  if (repos.length > 1 || inHome) {
    const c = yield* allReposSteps(repoReads(deps, issue, floor, inHome), repos, issue, floor, inHome); // prettier-ignore
    return c.ready ? { ready: true, outside: outsideRecord(c.outside), time: c.time } : c;
  }
  /** @type {Array<OutsideLanding & { time: string }>} */
  const all = [];
  /** @type {string[]} */
  const failed = [];
  for (const repo of repos) {
    let found;
    try {
      found = yield* repoLandings(deps, repo, issue, floor);
    } catch {
      found = null;
    }
    if (found) all.push(...found);
    else failed.push(repo);
  }
  const best = all.sort((a, b) => Date.parse(b.time) - Date.parse(a.time))[0];
  if (best) return { ready: true, outside: { repo: best.repo, ref: best.ref, sha: best.sha }, time: best.time }; // prettier-ignore
  const since = floor ? ` after ${floor}` : "";
  const why = failed.length ? ` (git could not be read in ${failed.join(", ")}; tried again at the next sweep)` : ""; // prettier-ignore
  return { ready: false, missing: `no commit of ${issueLabel(issue)} on main${since}${why}` };
}

/** The time of the issue's newest failed proof (#340, read only once a commit was found), as
 * steps: `at` null with no failed proof or no GitHub issues repo; `missing` when the comments (or
 * the origin) cannot be read: nothing moves, the next round tries again.
 * @param {string} dir the folder whose GitHub context names the issues repo @param {string} issue
 * @returns {GitSteps<{ at: string | null } | { missing: string }>} */
function* failedProofSteps(dir, issue) {
  const again = "; nothing moves, tried again at the next sweep";
  let ctx;
  try {
    ctx = yield* contextSteps(dir);
  } catch (e) {
    return { missing: `the GitHub settings of ${dir} could not be read: ${String(e)}${again}` };
  }
  if (ctx.failed) return { missing: `the GitHub repo of ${dir} could not be read${again}` };
  const n = parseIssueRef(issue)?.number;
  if (!ctx.issues || !n) return { at: null };
  const label = `${ctx.issues}#${n}`;
  const r = yield { repo: dir, args: ["api", `repos/${ctx.issues}/issues/${n}/comments`, "--paginate", "--slurp"], gh: true }; // prettier-ignore
  try {
    if (r.status !== 0) throw new Error("gh failed");
    const failed = newestFailedProof(r.out, label);
    // A failed proof whose time cannot be read is no time to compare with: a failed read.
    if (failed && !Number.isFinite(Date.parse(failed.at))) throw new Error("no time");
    return { at: failed?.at ?? null };
  } catch {
    return { missing: `the comments of ${label} could not be read${again}` };
  }
}

/** The evidence of one issue over the project's repositories, as steps: a landing after the
 * flow's floor (landFloor) that is also after the issue's newest failed proof passes, with the
 * steps it skipped (skippedOf); none, or a failed read, is not ready.
 * @param {EvidenceDeps} deps @param {string} issue @param {FlowState} state
 * @returns {GitSteps<ReturnType<OutsideCheck>>} */
function* checkSteps(deps, issue, state) {
  let repos, home;
  try {
    // #283: where the repos keep their own lists only the issue's home is read; no home: not ready.
    home = deps.home(issue);
  } catch (e) {
    return { ready: false, missing: e instanceof Error ? e.message : String(e) };
  }
  try {
    repos = home ? [home.dir] : deps.repos();
  } catch (e) {
    return { ready: false, missing: `the project's repositories could not be read: ${String(e)}` }; // prettier-ignore
  }
  const floor = landFloor(state);
  let c = yield* landedSteps(deps, issue, repos, !!home, floor);
  if (!c.ready) return c;
  const failed = yield* failedProofSteps(repos[0] ?? "", issue);
  if ("missing" in failed) return { ready: false, missing: failed.missing };
  if (failed.at && !(floor && Date.parse(failed.at) <= Date.parse(floor))) {
    c = yield* afterFailedSteps(deps, issue, !!home, c, failed.at);
    if (!c.ready) return c;
  }
  const skipped = skippedOf(state, c.time);
  return { ready: true, outside: c.outside, ...(skipped.length ? { skippedSteps: skipped } : {}) };
}

/** Code that failed its proof does not count again (#245, #340): the repos that take part are the
 * ones the first run (`first`, the issue's own floor) landed; the landing is ready when at least
 * one of them has a commit after the failed proof (`at`), and it carries every taking repo's
 * commit: the newer one, else its newest counted one.
 * @param {EvidenceDeps} deps @param {string} issue @param {boolean} inHome
 * @param {Extract<Landed, { ready: true }>} first @param {string} at @returns {GitSteps<Landed>} */
function* afterFailedSteps(deps, issue, inHome, first, at) {
  const taking = outsideList({ outside: first.outside });
  const repos = [...new Set(taking.map((o) => o.repo))];
  const again = yield* landedSteps(deps, issue, repos, inHome, at);
  if (!again.ready)
    return { ready: false, missing: `${again.missing} (its newest failed proof, ${at}, needs a new commit)` }; // prettier-ignore
  const fresh = outsideList({ outside: again.outside });
  const all = taking.map((o) => fresh.find((f) => f.repo === o.repo) ?? o);
  return { ready: true, outside: outsideRecord(all), time: again.time };
}

/** `home` (#283): the issue's home child (github-context homeChild), the default read in projectDir.
 * @typedef {{ projectDir: string, formOf?: (repo: string) => RefForm, codeOf?: (repo: string) => string | null, repos?: () => string[], home?: EvidenceDeps["home"], fetched?: Map<string, boolean> }} CheckOpts */

/** @param {CheckOpts} opts @returns {EvidenceDeps} */
const evidenceDeps = (opts) => ({
  repos: opts.repos ?? (() => landingRepos(opts.projectDir)),
  home: opts.home ?? ((issue) => homeChild(issue, opts.projectDir)),
  formOf: opts.formOf,
  codeOf: opts.codeOf,
  fetched: opts.fetched,
});

/**
 * The OutsideCheck (#191): a commit on local main or on the remote's main branch of one of the
 * project's repositories that cites `issue` in that repo's form, after the flow's `landAfter`.
 * The newest such commit passes; none, or a failed git read, is not ready (nothing moves; the next
 * sweep asks again). Synchronous: the explicit move of one issue. The sweep uses makeLandingCheckAsync.
 * With 2+ repos every repo taking part must have landed (outside-landing.repos.js; gh is read).
 * @param {CheckOpts & { git?: Git, gh?: Git }} opts @returns {OutsideCheck}
 */
export function makeLandingCheck(opts) {
  const git = opts.git ?? realGit;
  const deps = evidenceDeps(opts);
  return (issue, state) => runSync(checkSteps(deps, String(issue), state), git, opts.gh);
}

/** The same check, not blocking the server (the sweep). `fetched`: each repo's fetch result this
 * round, a failure included (one fetch per repo a round).
 * @param {CheckOpts & { git?: AsyncGit, gh?: AsyncGit }} opts @returns {AsyncOutsideCheck} */
export function makeLandingCheckAsync(opts) {
  const git = opts.git ?? realGitAsync;
  const deps = evidenceDeps(opts);
  return (issue, state) => runAsync(checkSteps(deps, String(issue), state), git, opts.gh);
}

/** @typedef {import("./tasks-store.outside-land.js").OutsideLand} OutsideLand */

/**
 * One sweep (#191): every open flow task at Plan or Build (both only in a project built outside the
 * hub) or Ready, not published whose landing check passes is moved to Proof by `landOutside`; after
 * a move the board goes to every page (`broadcast`). Resolves to the board as it is after the sweep.
 * @param {{
 *   readTasks: () => Task[],
 *   check: OutsideCheck | AsyncOutsideCheck,
 *   landOutside: (land: OutsideLand) => { list: Task[], info: string } | { skipped: string },
 *   broadcast: (obj: { type: "tasks", tasks: Task[] }) => void,
 *   buildOutside: () => boolean,
 *   log?: (line: string) => void,
 * }} deps
 * @returns {Promise<Task[]>}
 */
export async function sweepLandings(deps) {
  const log =
    deps.log ??
    ((line) => {
      console.log(`[outside-landing] ${line}`);
    });
  let list = deps.readTasks();
  let moved = false;
  for (const t of list) {
    const flow = t.flow;
    if (!isOpenFlow(t) || !flow || !OUTSIDE_SOURCES.includes(flow.at)) continue;
    if (needsBuildOutside(flow.at) && !deps.buildOutside()) continue;
    const c = await deps.check(flow.issue, flow);
    if (!c.ready) continue;
    // The first repo's commit names the move; `outside` carries every repo's (#198).
    const first = /** @type {OutsideLanding} */ (outsideList({ outside: c.outside })[0]);
    const skipped = c.skippedSteps ? { skippedSteps: c.skippedSteps } : {};
    const res = deps.landOutside({ issue: flow.issue, taskId: t.id, from: flow.at, landAfter: flow.landAfter, ...first, outside: c.outside, ...skipped }); // prettier-ignore
    if ("skipped" in res) {
      log(`${issueLabel(flow.issue)} not moved: ${res.skipped}`);
      continue;
    }
    log(res.info);
    list = res.list;
    moved = true;
  }
  if (moved) deps.broadcast({ type: "tasks", tasks: list });
  return list;
}

/** Whether the project is built outside the hub. @param {string} projectDir */
export const buildOutsideOf = (projectDir) => () => readBuildOutside(projectDir);
