// issuekit push-check — the push STAGE's gate, as a TOOL.
//
// push-method §1 is six machine-checkable steps: clean tree, way of working, upstream, fast-forward,
// verdicts still green, checks. Left to an agent, the same six steps cost 13–37 tool calls and
// 0.6–2.1M cache-read tokens per push (token audit 2026-09-01, id commit-push-cli): the analyst
// re-read the issue thread, the transcript, the diff and the CI config before one `git push`. None
// of that reading changes the answer — the gate has exactly one, and it is derived here, once.
//
// What this verb does NOT do: push. The publish is still the lane's ONE bare `git push <remote>
// <branch>` — the shape both permission layers recognise (ui/lib/consequential.js
// `pushTargetIn`), where the way of working draws routine vs deploy-reaching and `policy.push`
// asks the human for the consequential half. A tool that pushed from inside a `node` process would
// be invisible to both gates, so the receipt ends with the exact command instead, and the agent runs
// it. Two calls, no bypass.
//
// The verdict parsing is a PORT of plugin/hooks/commit-gate.sh `latest_verdict` — same headings,
// same asymmetry (a pass must be the whole verdict line; a block matches on its leading word; an
// unrecognised verdict word is UNKNOWN, never a pass). The gate judged the commit when it landed;
// this judges whether that judgement still stands today, and it must read the lanes the same way.
import { readBranchModel, deployReaching } from "../../lib/branch-doctrine.js";
import { verbRepos, maybeSwitchUser, mark, str, codeFolder } from "./issuekit-lib.js";
import { ISSUE_REF_PATTERN } from "../../lib/github-context.js";
import { run, gh, git, ownerPushRefusal } from "./issuekit-remote.js";
import { prGateFacts, conflictBlocker, mayLinkUpstream } from "./issuekit-plumb.js";
import { findWorkspace, repoFor } from "../../lib/workspace.js";
import { resolveProjectDir } from "../../lib/project-settings.js";
import { readHowFar, howFarStop, HOW_FAR_LABELS } from "./how-far.js";
import { checkoutState, GIT_RUN } from "./issuekit-checkout.js";
import { readShell } from "../../lib/shell-read.js";
import { pushRefOf } from "../../lib/consequential.read.js";
import { checkoutOf } from "../../lib/framework-remote.js";
import { parseOpenPr, rangeBase, rangeOf } from "./issuekit-push.open-pr.js";
import path from "node:path";

export { GIT_RUN, publishRange, fetchedRange } from "./issuekit-checkout.js";
export { issueBranchBase } from "./issuekit-push.open-pr.js";
/** @typedef {import("./issuekit-push.open-pr.js").OpenPr} OpenPr */

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {import("./issuekit-lib.js").GhNode} GhNode */
/** @typedef {ReturnType<typeof readBranchModel>} Doctrine */

/**
 * The newest verdict in one lane, read the way the commit gate reads it.
 * @typedef {{ state: "pass" | "blocked" | "unknown" | "none", sha: string, heading: string }} LaneVerdict
 */
/**
 * One published issue's pipeline state. `howFar` is the body's "How far" line (readHowFar);
 * `pipeline` = a `qa:`/`review:` lane label, or a lane verdict other than "none".
 * @typedef {{ num: string, readable: boolean, labels: string[], qa: LaneVerdict, review: LaneVerdict,
 *   howFar: import("./how-far.js").HowFar, pipeline: boolean }} IssueState
 */
/**
 * Where the commit a check rollup belongs to sits relative to the tip being published.
 * `tip` = the rollup IS this push's tip. `ancestor` = the rollup is for code already published,
 * and this push stacks commits on top of it. `unrelated` = neither (a diverged or foreign head).
 * `unknown` = no SHA, or a commit this clone does not have — fail-closed, treated as `unrelated`.
 * @typedef {"tip" | "ancestor" | "unrelated" | "unknown"} HeadRelation
 */
/**
 * The CI evidence for the branch. `failed`/`pending` are the rollup's own contexts; `hard` is a
 * blocker that is NOT a check (a CONFLICTING merge) and so can never be explained away by where
 * the rollup sits. `headSha` is the commit the rollup belongs to, `headRel` its position. `base` is
 * the pull request's base branch; `resolved` names `<remote>/<base>` when the tip being pushed
 * already contains it (the conflict is resolved by this push: `pr update --resolve`, #172).
 * @typedef {{ kind: "pr" | "run" | "none", pr: number | null, failed: string[], pending: string[],
 *   hard: string[], headSha: string, headRel: HeadRelation, detail: string, base?: string,
 *   resolved?: string }} Checks
 */
/**
 * Everything the verdict needs, gathered once (collectFacts) — a plain object so the decision is
 * testable without a repo. `tip` is HEAD's full SHA: the commit this push would make the remote's.
 * @typedef {{
 *   branch: string, current: string, remote: string, upstream: string | null, setUpstream: boolean,
 *   dirty: string[], ahead: number | null, behind: number | null, tip: string,
 *   commits: { sha: string, subject: string }[], rangeError: string | null,
 *   issues: IssueState[], checks: Checks,
 *   doctrine: Doctrine, reaches: boolean | null, waysDir?: string,
 * }} PushFacts
 */

const PASS_NOTE = "( \\((re-?QA|re-?review|re-?run|round [0-9]+)\\))?[ \\t]*(\\n|$)";
const LANES = {
  qa: {
    lane: /(^|\n)## (🧪 )?QA( \([^)\n]*\))? —/,
    pass: new RegExp(`(^|\\n)## (🧪 )?QA( \\([^)\\n]*\\))? — PASS${PASS_NOTE}`, "i"),
    key: "qa-verified",
    block: /(^|\n)## (🧪 )?QA( \([^)\n]*\))? — (blocked|fail)/i,
  },
  review: {
    lane: /(^|\n)## (🔎 )?REVIEW( \([^)\n]*\))? —/,
    pass: new RegExp(`(^|\\n)## (🔎 )?REVIEW( \\([^)\\n]*\\))? — pass${PASS_NOTE}`, "i"),
    key: "review-verified",
    block: /(^|\n)## (🔎 )?REVIEW( \([^)\n]*\))? — (changes|needs-attention|blocked|reject)/i,
  },
};

/** A `gh --json` payload as a list of nodes, or nothing — never `any`.
 * @param {string} raw @returns {GhNode[]} */
const nodesOf = (raw) => {
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(raw || "[]");
  } catch {
    return [];
  }
  return Array.isArray(parsed) ? /** @type {GhNode[]} */ (parsed) : [];
};

/**
 * The LATEST verdict in a lane — not the latest pass. An older pass must not outlive a newer block.
 * @param {"qa" | "review"} lane @param {string[]} comments bodies, oldest first
 * @returns {LaneVerdict} */
export function laneVerdict(lane, comments) {
  const L = LANES[lane];
  const last = comments.filter((b) => L.lane.test(b)).at(-1);
  if (last === undefined) return { state: "none", sha: "", heading: "" };
  const heading = (L.lane.exec(last)?.[0] ?? "").replace(/^\n/, "");
  const line = last.slice(last.indexOf(heading)).split("\n")[0] ?? heading;
  if (L.pass.test(last)) {
    const sha = [...last.matchAll(new RegExp(`${L.key}: ([0-9a-f]{7,40})`, "g"))].at(-1)?.[1] ?? "";
    return { state: "pass", sha, heading: line };
  }
  if (L.block.test(last)) return { state: "blocked", sha: "", heading: line };
  return { state: "unknown", sha: "", heading: line.slice(0, 120) };
}

/** @typedef {import("./issuekit-lib.js").VerbRepos} VerbRepos */

/** Issue numbers cited by the commits being published — each `(#N)` (or `(issue N)` in the
 * `words` form), once, in order.
 * @param {{ subject: string }[]} commits @param {VerbRepos["form"]} [form] */
export function citedIssues(commits, form = "hash") {
  /** @type {string[]} */ const out = [];
  const re = new RegExp(ISSUE_REF_PATTERN[form].source, "g");
  for (const c of commits)
    for (const m of c.subject.matchAll(re)) {
      const n = m[1] ?? "";
      if (n && !out.includes(n)) out.push(n);
    }
  return out;
}

/** Steps 1–4: where you are, the model, the upstream, fast-forward.
 * @param {PushFacts} f @param {string[]} stops @param {string[]} flags */
function judgeTree(f, stops, flags) {
  if (f.branch !== f.current)
    stops.push(
      `checked out "${f.current}", asked to publish "${f.branch}" — you publish HEAD; switching is not yours (re-brief, or the developer switches in its worktree)`,
    );
  // A dirty tree is never touched (no stage, no stash, no clean) — but a push publishes COMMITS,
  // and the human's own uncommitted edits sitting beside them are not a reason to withhold the
  // pipeline's work (every live brief said "leave them alone; report them"). Reported, untouched.
  if (f.dirty.length)
    flags.push(
      `tree DIRTY — ${f.dirty.length} uncommitted entr${f.dirty.length === 1 ? "y" : "ies"}, UNTOUCHED and not published: ${f.dirty.slice(0, 6).join(", ")}${f.dirty.length > 6 ? ", …" : ""}`,
    );
  if (!f.doctrine)
    flags.push(
      `no way of working recorded for ${f.waysDir ?? "this folder"} (no valid \`waysOfWorking\` block in \`.xenomoon/settings.json\`) — every push gates as a push to \`main\``,
    );
  if (!f.upstream && !f.setUpstream)
    stops.push(
      `no upstream for ${f.branch} — would run \`git push -u ${f.remote} ${f.branch}\`; set one only for the issue's own branch, \`<prefix>/<N>-…\` (Publish passes --issue <N>), or when a brief NAMES remote+branch (re-run with --set-upstream)`,
    );
  if (f.rangeError) stops.push(`cannot list the commits this push would publish (${f.rangeError})`);
  if (f.behind !== null && f.behind > 0)
    stops.push(
      `behind ${f.remote}/${f.branch} by ${f.behind} — not fast-forward; the sync/rebase belongs to \`issuekit branch sync\` or the developer in an isolated worktree, never to the push lane`,
    );
  if (f.ahead === 0) flags.push(`nothing to publish — ${f.remote}/${f.branch} already has HEAD`);
}

/** Step 5: is the judgement that let each commit land still standing?
 * @param {IssueState} i @param {string[]} stops @param {string[]} flags */
function judgeIssue(i, stops, flags) {
  if (!i.readable) {
    stops.push(`#${i.num} could not be read (gh failed or no such issue) — fail-closed`);
    return;
  }
  const bad = i.labels.filter((l) => l === "qa:blocked" || l === "review:changes");
  if (bad.length)
    stops.push(`#${i.num} carries ${bad.join(" + ")} — back to implement (owning stage)`);
  for (const lane of /** @type {const} */ (["qa", "review"])) {
    const v = i[lane];
    if (v.state === "blocked")
      stops.push(
        `#${i.num} newest ${lane.toUpperCase()} verdict blocks: "${v.heading}" — back to implement`,
      );
    else if (v.state === "unknown")
      flags.push(
        `#${i.num} ${lane.toUpperCase()} verdict word not recognised: "${v.heading}" — a human reads it`,
      );
  }
  if (!i.pipeline)
    flags.push(
      `#${i.num} shows NO pipeline state (no lane label, no verdict) — not this pipeline's issue?`,
    );
}

/** Does the issue show pipeline state: a lane label, or a lane verdict other than "none"?
 * @param {string[]} labels @param {LaneVerdict} qa @param {LaneVerdict} review */
const showsPipeline = (labels, qa, review) =>
  labels.some((l) => /^(qa|review):/.test(l)) || qa.state !== "none" || review.state !== "none";

/** The project's way of working in the shape the stop points read (ui/lib/stop-points.js), from
 * the gate's doctrine; null when none is recorded (howFarStop then reads the full stop list).
 * @param {Doctrine} d @returns {import("../../lib/ways-of-working.js").WaysOfWorking | null} */
export function stopWays(d) {
  if (!d) return null;
  const develop = d.model === "pr-into-develop" ? { develop: d.dev } : {};
  return { way: d.model, main: d.prod, goLive: "none", ...develop };
}

/** The contract's "How far" line against the push (#151) — THE one check, shared by push-check
 * (judgeHowFar) and the actual push gate (`pushContractStops` → ui/lib/consequential.js
 * `pushDecision`). A push to a work branch is move "push": only a readable stop below it ("no
 * commit", "commit") refuses; no line or an unreadable line keeps the pass it had. A push that
 * reaches the deploy branch (or whose line cannot be drawn) is the route's last-point move
 * ("deploy"); there no line is a STOP when the issue shows pipeline state, else a FLAG (no contract
 * to check against). An unreadable issue is skipped here (judgeIssue owns it).
 * @param {IssueState[]} issues @param {boolean | null} reaches @param {Doctrine} doctrine
 * @returns {{ stops: string[], flags: string[] }} */
export function howFarPushStops(issues, reaches, doctrine) {
  /** @type {string[]} */ const stops = [];
  /** @type {string[]} */ const flags = [];
  const ways = stopWays(doctrine);
  for (const i of issues) {
    if (!i.readable) continue;
    if (reaches === false) {
      const read = i.howFar !== "none" && i.howFar !== "unclear";
      const stop = read ? howFarStop(i.howFar, "push", i.num, doctrine?.prod, ways) : "";
      if (stop) stops.push(stop);
      continue;
    }
    if (i.howFar === "none" && !i.pipeline) {
      flags.push(
        `#${i.num} has no "How far" line and no pipeline state — not checked against a contract`,
      );
      continue;
    }
    const stop = howFarStop(i.howFar, "deploy", i.num, doctrine?.prod, ways);
    if (stop) stops.push(stop);
  }
  return { stops, flags };
}

/** @param {PushFacts} f @param {string[]} stops @param {string[]} flags */
function judgeHowFar(f, stops, flags) {
  const r = howFarPushStops(f.issues, f.reaches, f.doctrine);
  stops.push(...r.stops);
  flags.push(...r.flags);
}

/** `git log <range> --format=%h\t%s` lines → commits. @param {string} out */
const commitLines = (out) =>
  out
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [sha, ...rest] = l.split("\t");
      return { sha: sha ?? "", subject: rest.join("\t") };
    });

/** The reads `pushContractStops` makes, each in the pushed repo's folder `at`; injectable. */
export const PUSH_CONTRACT_IO = {
  /** The branch's configured remote, or null. @param {string} branch @param {string} at */
  remoteOf: (branch, at) => {
    const out = run("git", ["config", `branch.${branch}.remote`], { allowFail: true, cwd: at });
    return out.out.trim() === "" ? null : out.out.trim();
  },
  /** The commits the push of `branch` publishes: `<remote>/<branch>..<branch>`; with no such
   * remote ref, the branch's commits on no branch of that remote; failing both: no commits when
   * `at` is no git repository (nothing is published from there; the hook tests' plain folders),
   * else a throw — read as unreadable, which asks — never HEAD's range (#158).
   * @param {string} remote @param {string} branch @param {string} at */
  commits: (remote, branch, at) => {
    /** @param {string[]} args */
    const git_ = (args) => run("git", args, { allowFail: true, cwd: at });
    const range = `refs/remotes/${remote}/${branch}..refs/heads/${branch}`;
    const log = git_(["log", range, "--format=%h\t%s"]);
    if (log.status === 0) return commitLines(log.out);
    // A first push (no remote ref): the branch's commits on no branch of that remote.
    const first = git_(["log", `refs/heads/${branch}`, "--not", `--remotes=${remote}`, "--format=%h\t%s"]); // prettier-ignore
    if (first.status === 0) return commitLines(first.out);
    if (git_(["rev-parse", "--git-dir"]).status !== 0) return [];
    throw new Error(
      `the branch ${branch} could not be read: ${first.err || `exit ${first.status}`}`,
    );
  },
  /** @param {string} at */
  repos: (at) => verbRepos({}, at),
  /** @param {string} repo @param {string} num @returns {IssueState} */
  issue: (repo, num) => collectIssue(repo, num),
};

/** The How-far STOPs for the ACTUAL push command `cmd` run in `cwd` (#151 C1), judged by
 * `howFarPushStops` on the issues cited by the commits it publishes, and what could not be read
 * (#151 T1). Only the routine shape (`pushRefOf`, the parse behind `pushTarget`) is read: its remote
 * (else the branch's configured remote, else origin), its branch, its `-C` folder or the `cd`
 * folder of `cd <dir> && git push …` when that is a checkout of `projectDir` (#158; default `cwd`). Any other shape,
 * an unreadable issue, an unreadable line or a read that throws (no repo, no gh) is named in
 * `unreadable`, which `pushDecision` turns into an ask where today allows. An issue with no line,
 * or no cited issue (checked before the issues repo is read), adds nothing: today's decision.
 * @param {string} cmd @param {string} cwd @param {Doctrine} doctrine @param {boolean | null} reaches
 * @param {typeof PUSH_CONTRACT_IO} [io] @param {string} [projectDir] the session's project folder
 * @returns {{ stops: string[], unreadable: string[] }} */
export function pushContractStops(
  cmd,
  cwd,
  doctrine,
  reaches,
  io = PUSH_CONTRACT_IO,
  projectDir = cwd,
) {
  // prettier-ignore
  try {
    const r = readShell(cmd);
    const ref = pushRefOf(cmd, r, checkoutOf(projectDir));
    if (!ref)
      return { stops: [], unreadable: ["the push is not the routine `git push <remote> <branch>` shape, so the commits it publishes cannot be read"] }; // prettier-ignore
    const at = ref.dir ? path.resolve(cwd, ref.dir) : cwd;
    const remote = ref.remote === "" ? (io.remoteOf(ref.branch, at) ?? "origin") : ref.remote;
    const commits = io.commits(remote, ref.branch, at);
    // No commit cites an issue in either form: no contract to read, so no repo is needed.
    if (!citedIssues(commits, "hash").length && !citedIssues(commits, "words").length)
      return { stops: [], unreadable: [] };
    const repos = io.repos(at);
    const cited = citedIssues(commits, repos.form).map((n) => io.issue(repos.issues, n));
    const unreadable = cited.flatMap((i) =>
      !i.readable
        ? [`issue #${i.num} could not be read`]
        : i.howFar === "unclear"
          ? [`issue #${i.num} has a "How far" line that cannot be read`]
          : [],
    );
    const judged = cited.filter((i) => i.readable && i.howFar !== "none" && i.howFar !== "unclear");
    return { stops: howFarPushStops(judged, reaches, doctrine).stops, unreadable };
  } catch (e) {
    return { stops: [], unreadable: [`a git or gh read failed: ${e instanceof Error ? e.message : String(e)}`] }; // prettier-ignore
  }
}

/** 7 chars of a SHA, the length every receipt line already prints. @param {string} sha */
const short = (sha) => sha.slice(0, 7) || "?";

/**
 * Step 6: checks. Red stops — EXCEPT a red whose rollup is a strict ancestor of the tip being
 * pushed. That red is bound to code the remote already has, and the commits on top of it are
 * typically its fix: STOPping there blocks the only action that can clear the red, so the gate's
 * own correct answer becomes "override me" (PR #239 2026-11-22, PR #244 2026-11-24, both pushed
 * on an owner override). It is downgraded to a FLAG that names both SHAs. A rollup AT the tip, or
 * unrelated to it, keeps the STOP untouched — that is the case the gate exists for. There is no
 * flag, env var or --force anywhere here: the gate is made correct, not bypassable.
 * @param {PushFacts} f @param {string[]} stops @param {string[]} flags */
function judgeChecks(f, stops, flags) {
  const c = f.checks;
  const where = c.pr ? ` on PR #${c.pr}` : "";
  for (const h of c.hard)
    if (c.resolved)
      flags.push(`${h}${where} — the tip being pushed (${short(f.tip)}) already contains ${c.resolved}, so this push resolves it`); // prettier-ignore
    else stops.push(`${h}${where} — the developer resolves it in a worktree; not the push lane`);
  if (c.failed.length && c.headRel === "ancestor")
    flags.push(
      `checks RED${where}: ${c.failed.join(", ")} — but that rollup is for ${short(c.headSha)}, ` +
        `a strict ANCESTOR of the tip being pushed (${short(f.tip)}): the red belongs to code ` +
        `${f.remote}/${f.branch} ALREADY has, and this push adds ${f.ahead ?? "?"} commit(s) on ` +
        `top of it, re-firing CI. Not a blocker — report it and re-check the new run after the push.`,
    );
  else if (c.failed.length)
    stops.push(
      `checks RED${where}: ${c.failed.join(", ")} — the owning stage fixes; you do not push over red`,
    );
  if (c.pending.length)
    flags.push(
      `checks PENDING${where}: ${c.pending.join(", ")} — name the decision in your report, never wait silently`,
    );
  if (c.kind === "none") flags.push(`no CI evidence: ${c.detail}`);
}

/**
 * The decision. STOPs end the stage (exit 1, each naming the stage that owns the fix); FLAGS go in
 * the receipt for the report and never block. Pure — every input is a fact already gathered.
 * @param {PushFacts} f
 * @returns {{ stops: string[], flags: string[] }} */
export function pushGateVerdict(f) {
  /** @type {string[]} */ const stops = [];
  /** @type {string[]} */ const flags = [];
  judgeTree(f, stops, flags);
  for (const i of f.issues) judgeIssue(i, stops, flags);
  judgeHowFar(f, stops, flags);
  if (!f.issues.length && f.commits.length)
    flags.push("no (#N) in the published commits — nothing to verify against an issue");
  judgeChecks(f, stops, flags);
  return { stops, flags };
}

/** Local git ancestry, injectable so `relateHead` is testable without a repo. */
export const GIT_ANCESTRY = {
  /** @param {string} sha */
  has: (sha) => run("git", ["cat-file", "-e", `${sha}^{commit}`], { allowFail: true }).status === 0,
  /** @param {string} a @param {string} b */
  isAncestor: (a, b) =>
    run("git", ["merge-base", "--is-ancestor", a, b], { allowFail: true }).status === 0,
};

/**
 * Where the rollup's commit sits relative to the tip being published. A SHA this clone does not
 * have is `unknown`, never "probably fine": the whole point of the downgrade is that the ancestry
 * was PROVEN locally, and an unproven one must keep its STOP.
 * @param {string} headSha @param {string} tip @param {typeof GIT_ANCESTRY} [git_]
 * @returns {HeadRelation} */
export function relateHead(headSha, tip, git_ = GIT_ANCESTRY) {
  if (!headSha || !tip) return "unknown";
  if (headSha === tip) return "tip";
  // Abbreviated forms of the same commit are the same commit (gh prints 40, git log 7).
  if (headSha.startsWith(tip) || tip.startsWith(headSha)) return "tip";
  if (!git_.has(headSha) || !git_.has(tip)) return "unknown";
  return git_.isAncestor(headSha, tip) ? "ancestor" : "unrelated";
}

const PENDING_RE = /:\s*(PENDING|QUEUED|IN_PROGRESS|EXPECTED|WAITING)$/;

/** The gh call of `readOpenPr`, injectable so the read is testable without gh.
 * @param {string} repo @param {string} branch @returns {{ status: number, out: string, err: string }} */
export const GH_PR_LIST = (repo, branch) =>
  gh(["pr", "list", "-R", repo, "--head", branch, "--state", "open", "--json", "number"], { allowFail: true }); // prettier-ignore

/** THE one read of a branch's open pull request (#180; push-check, `issuekit branch update`):
 * open (with its number) / none / unreadable — see `OpenPr` in issuekit-push.open-pr.js.
 * @param {string} repo `owner/name` @param {string} branch @param {typeof GH_PR_LIST} [list]
 * @returns {OpenPr} */
export const readOpenPr = (repo, branch, list = GH_PR_LIST) => parseOpenPr(list(repo, branch));

/** @param {string} repo @param {string} remote @param {string} branch @param {OpenPr} open
 * @returns {Checks} */
function collectChecks(repo, remote, branch, open) {
  if (open.state === "unreadable")
    return { kind: "none", pr: null, failed: [], pending: [], hard: [], headSha: "", headRel: "unknown", detail: `the open pull request could not be read (${open.reason})` }; // prettier-ignore
  const pr = open.state === "open" ? open.pr : null;
  if (pr !== null) {
    // `state=` is the PR's own state, moot here (we filtered to OPEN); a CONFLICTING mergeable stays
    // a blocker — a push onto a conflicting PR is work for the developer, not the lane. It is `hard`
    // because it is not a check: no rollup SHA can ever explain it away.
    const g = prGateFacts(repo, pr);
    const pending = g.checks.filter((b) => PENDING_RE.test(b));
    const failed = g.checks.filter((b) => !PENDING_RE.test(b));
    const hard = g.conflicting ? [conflictBlocker(pr)] : [];
    return {
      kind: "pr",
      pr,
      failed,
      pending,
      hard,
      headSha: g.headSha,
      headRel: "unknown",
      base: g.base,
      detail: `PR #${pr}`,
    };
  }
  const r = nodesOf(
    gh(
      [
        "run",
        "list",
        "-R",
        repo,
        "--branch",
        branch,
        "-L",
        "1",
        "--json",
        // headSha rides along on the call we already make — the run IS a rollup bound to a commit,
        // and without its SHA a red run on an older head reads exactly like a red at the tip.
        "status,conclusion,workflowName,headSha",
      ],
      { allowFail: true },
    ).out,
  )[0];
  const base = { pr: null, failed: [], pending: [], hard: [], headRel: /** @type {const} */ ("unknown") }; // prettier-ignore
  if (!r)
    return {
      ...base,
      kind: "none",
      headSha: "",
      detail: `no workflow run on ${remote}/${branch} (not CI-covered, or never pushed)`,
    };
  const raw =
    /** @type {{ status?: string, conclusion?: string, workflowName?: string, headSha?: string }} */ (
      r
    );
  const name = raw.workflowName ?? "run";
  const run_ = { ...base, kind: /** @type {const} */ ("run"), headSha: raw.headSha ?? "" };
  if (raw.status !== "completed")
    return { ...run_, pending: [`${name}: ${(raw.status ?? "").toUpperCase()}`], detail: name };
  const ok = ["success", "neutral", "skipped"].includes(raw.conclusion ?? "");
  if (!ok)
    return { ...run_, failed: [`${name}: ${(raw.conclusion ?? "").toUpperCase()}`], detail: name };
  return { ...run_, detail: `${name}: ${raw.conclusion}` };
}

/** @param {string} repo @param {string} num @returns {IssueState} */
function collectIssue(repo, num) {
  const unreadable = () => ({
    num,
    readable: false,
    labels: [],
    qa: laneVerdict("qa", []),
    review: laneVerdict("review", []),
    howFar: /** @type {const} */ ("none"),
    pipeline: false,
  });
  const r = gh(["issue", "view", num, "-R", repo, "--json", "labels,comments,body"], {
    allowFail: true,
  });
  if (r.status !== 0 || !r.out) return unreadable();
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(r.out);
  } catch {
    return unreadable();
  }
  const node = /** @type {GhNode} */ (parsed && typeof parsed === "object" ? parsed : {});
  const labels = (node.labels ?? [])
    .map((l) => (typeof l === "string" ? l : (l.name ?? "")))
    .filter(Boolean);
  const comments = (node.comments ?? []).map((c) => c.body ?? "");
  const qa = laneVerdict("qa", comments);
  const review = laneVerdict("review", comments);
  return {
    num,
    readable: true,
    labels,
    qa,
    review,
    howFar: readHowFar(node.body),
    pipeline: showsPipeline(labels, qa, review),
  };
}

/** THE entry step of every verb that acts on code (#140): at the parent of a one-child workspace
 * the process moves into that child (`codeFolder`), so every git and gh call, config read and
 * `branchDoctrine` of the verb runs where it would run inside the child — no call site can forget
 * a cwd. Anywhere else (a child, a plain repo, two or more children) nothing changes. */
export function enterCodeFolder() {
  const dir = codeFolder(process.cwd());
  if (dir !== process.cwd()) process.chdir(dir);
}

/** The folder the way of working of `cwd` is looked up in: its project (`resolveProjectDir`, so a
 * git worktree maps to the main checkout's project), else `cwd` itself. Named by every refusal.
 * @param {string} cwd @returns {string} */
export function waysFolder(cwd) {
  return resolveProjectDir(cwd) || cwd;
}

/** THE way of working of the folder `cwd`: the `waysOfWorking` block of its project's
 * `.xenomoon/settings.json`. In a multi-repo workspace the block lives in the bound PARENT
 * (probe #35 item 11) — so a child with no block of its own reads the workspace parent's,
 * resolved via the manifest. The one reader for push-check and the branch/pr/promote verbs.
 * @param {string} cwd @returns {Doctrine} */
export function branchDoctrine(cwd) {
  const dir = waysFolder(cwd);
  const own = dir ? readBranchModel(dir) : null;
  if (own || !dir) return own;
  const ws = findWorkspace(dir);
  return ws && repoFor(ws, dir) ? readBranchModel(ws.root) : null;
}

/** Fetch the pull request's base into `refs/remotes/<remote>/<base>` (explicit refspec, so a
 * narrowed `remote.<name>.fetch` cannot skip it); true when the fetch succeeded.
 * @param {string} remote @param {string} base */
const fetchBase = (remote, base) =>
  run("git", ["fetch", remote, `+refs/heads/${base}:refs/remotes/${remote}/${base}`], { allowFail: true }).status === 0; // prettier-ignore

/** Gather every fact the verdict reads, in the order push-method lists them.
 * @param {string} askedBranch @param {Flags} flags @returns {{ repos: VerbRepos, facts: PushFacts }} */
function collectFacts(askedBranch, flags) {
  const repos = verbRepos(flags);
  const current = git(["branch", "--show-current"]);
  if (!current)
    throw new Error("not on a branch (detached HEAD or not a git repo) — nothing to publish");
  const branch = askedBranch || current;
  const upstream = git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]) || null;
  const remote = str(flags.remote) ?? upstream?.split("/")[0] ?? "origin";
  const setUpstream = mayLinkUpstream(branch, flags);
  const doctrine = branchDoctrine(process.cwd());
  // The pull request (and so its base) is read first: the base is fetched fresh, then the range
  // leaves out the commits already on it, and the ancestry below reads the fresh base (#172).
  // No open PR on an issue branch: the dev branch is that base (#180). Unreadable: STOP, no range.
  const open = readOpenPr(repos.code, branch);
  const checks = collectChecks(repos.code, remote, branch, open);
  const { base, own } = rangeBase(checks.base, open, branch, doctrine);
  const baseFetched = base ? fetchBase(remote, base) : false;
  const state = rangeOf(open, branch, checkoutState(remote, branch, GIT_RUN, { base }), { own, fetched: baseFetched, remote }); // prettier-ignore
  const { dirty, commits, rangeError } = state;
  // No upstream keeps ahead/behind null, as before: the `upstream NONE` / `--set-upstream` judgement
  // is unchanged. With one, they are counted against the destination, so they agree with the range.
  const ahead = upstream ? state.ahead : null;
  const behind = upstream ? state.behind : null;

  const reaches = deployReaching(branch, doctrine);
  const issues = citedIssues(commits, repos.form).map((n) => collectIssue(repos.issues, n));
  // The ancestry is read AFTER the fetch above, so the PR head is in this clone when the remote
  // has it. Anything still unresolvable stays "unknown" and keeps its STOP.
  const tip = git(["rev-parse", "HEAD"]);
  checks.headRel = relateHead(checks.headSha, tip);
  // Only a base fetched just now can resolve the conflict: a failed fetch keeps the hard STOP.
  const baseRef = `${remote}/${checks.base}`;
  if (checks.hard.length && baseFetched && GIT_ANCESTRY.isAncestor(baseRef, tip)) checks.resolved = baseRef; // prettier-ignore
  return {
    repos,
    facts: {
      branch,
      current,
      remote,
      upstream,
      setUpstream,
      dirty,
      ahead,
      behind,
      tip,
      commits,
      rangeError,
      issues,
      checks,
      doctrine,
      reaches,
      waysDir: waysFolder(process.cwd()),
    },
  };
}

/** @param {IssueState} i */
function issueLine(i) {
  if (!i.readable) return `issue      #${i.num}: UNREADABLE`;
  /** @param {"qa" | "review"} l */
  const lane = (l) => {
    const v = i[l];
    return `${l.toUpperCase()} ${v.state}${v.sha ? ` @${v.sha.slice(0, 7)}` : ""}`;
  };
  const labels = i.labels.filter((l) => /^(qa|review):/.test(l)).join(" ") || "no lane labels";
  const far = i.howFar === "none" || i.howFar === "unclear" ? i.howFar : HOW_FAR_LABELS[i.howFar];
  return `issue      #${i.num}: ${labels} · ${lane("qa")} · ${lane("review")} · how far ${far}`;
}

const REL_NOTE = {
  tip: "= the tip being pushed",
  ancestor: "ANCESTOR of the tip being pushed",
  unrelated: "not related to the tip being pushed",
  unknown: "commit not resolvable locally",
};

/** @param {Checks} c */
function checksLine(c) {
  if (c.kind === "none") return "checks     none";
  const tail = c.failed.length
    ? ` — RED: ${c.failed.join(", ")}`
    : c.pending.length
      ? ` — pending: ${c.pending.join(", ")}`
      : " — green";
  // The rollup's own SHA, always printed: every "is this red mine?" question starts here.
  const at = c.headSha ? ` @${short(c.headSha)} (${REL_NOTE[c.headRel]})` : "";
  const hard = c.hard.length ? ` — ${c.hard.join(", ")}` : "";
  return `checks     ${c.detail}${at}${tail}${hard}`;
}

/** @param {PushFacts} f */
function targetLine(f) {
  const model = f.doctrine ? `${f.doctrine.model}, main=${f.doctrine.prod}` : "no way of working";
  if (f.reaches === false) return `target     work branch (${model}) — routine push, no prompt`;
  if (f.reaches === true)
    return `target     REACHES THE DEPLOY BRANCH (${model}) — policy.push asks`;
  return `target     cannot draw the line (${model}) — gates as deploy-reaching`;
}

/** @param {PushFacts} f @param {VerbRepos} repos */
function receipt(f, repos) {
  const issues = repos.issues === repos.code ? "" : `, issues ${repos.issues}`;
  const lines = [`# push-check ${f.branch} → ${f.remote}/${f.branch}  (repo ${repos.code}${issues})`]; // prettier-ignore
  lines.push(`tree       ${f.dirty.length ? `DIRTY (${f.dirty.length}, untouched)` : "clean"}`);
  const counts = f.ahead !== null ? ` (ahead ${f.ahead}, behind ${f.behind})` : "";
  lines.push(`upstream   ${f.upstream ?? "NONE"}${counts}`);
  if (f.commits.length) {
    const first = f.commits.at(-1)?.sha ?? "";
    const last = f.commits[0]?.sha ?? "";
    lines.push(`publishes  ${first}..${last} — ${f.commits.length} commit(s):`);
    for (const c of f.commits.slice(0, 12)) lines.push(`             ${c.sha} ${c.subject}`);
  } else lines.push("publishes  nothing (no commits ahead)");
  for (const i of f.issues) lines.push(issueLine(i));
  lines.push(checksLine(f.checks), targetLine(f));
  return lines.join("\n");
}

/**
 * `issuekit push-check [branch] [--remote R] [--set-upstream] [--issue N]` — verify, and print the one push.
 * @param {string[]} pos @param {Flags} flags */
export function cmdPushCheck(pos, flags) {
  enterCodeFolder();
  maybeSwitchUser(flags, { mutating: false });
  const { repos, facts } = collectFacts(pos[0] ?? "", flags);
  const { stops, flags: notes } = pushGateVerdict(facts);
  console.log(receipt(facts, repos));
  for (const n of notes) console.log(`FLAG       ${n}`);
  mark("commit-push-cli", "push-check");
  if (stops.length) {
    console.error(
      `STOP ✗ — ${stops.length} blocker(s); nothing to push until the owning stage clears them:`,
    );
    for (const s of stops) console.error(`  • ${s}`);
    process.exit(1);
  }
  if (facts.ahead === 0) {
    console.log("PASS — nothing to publish; report the receipt.");
    return;
  }
  const u = facts.upstream ? "" : "-u ";
  // push-check only reads, so it runs with noAgentPush on; then the push it found is the owner's.
  const owner = ownerPushRefusal(process.cwd(), "The push");
  if (owner) {
    console.log(`PASS ✓ — ready for the owner. ${owner}\n  owner runs: git push ${u}${facts.remote} ${facts.branch}`); // prettier-ignore
    return;
  }
  console.log(
    `PASS ✓ — publish with exactly this, nothing chained:\n  git push ${u}${facts.remote} ${facts.branch}`,
  );
}
