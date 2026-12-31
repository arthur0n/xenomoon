#!/usr/bin/env node
// issuekit — deterministic, searchable GitHub-issue attempt log for agents.
//
// Standalone. No shared infra, no Lambda, no AWS. Deps: `gh` + git + Node only.
// Every write lands as a comment/issue on GitHub (the "conversation"); every
// attempt uses a fixed template with stable `<!-- issuekit:attempt -->` markers so
// later runs can SEARCH what was already tried and never repeat a failed approach.
//
// Branch/PR plumbing lives in issuekit-plumb.js (branch cleanup in issuekit-cleanup.js); shared
// helpers in issuekit-lib.js.

import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  str,
  strOr,
  ghNode,
  ghNodes,
  parseArgs,
  resolveRepo,
  maybeSwitchUser,
  verbRepos,
  enterProjectIdentity,
} from "./issuekit-lib.js";
import { cmdNew, cmdPatch, cmdClose } from "./issuekit-issue.js";
import { enterVerbIssue } from "./issuekit-issue-ref.js";
import { cmdBranch, cmdPr, cmdPromote, refusePrefix } from "./issuekit-plumb.js";
import { cmdDeployCheck } from "./issuekit-plumb.deploy.js";
import { cmdBranchContained, cmdCleanup } from "./issuekit-cleanup.js";
import { cmdWorktree } from "./issuekit-worktree.js";
import { cmdCommit, cmdFingerprint } from "./issuekit-commit.js";
import { cmdPushCheck } from "./issuekit-push.js";
import { cmdSecurityReview } from "./security-review.cli.js";
import { cmdFrameworkFix } from "./issuekit-framework.js";
import { cmdShow, printAttempts } from "./issuekit-show.js";
import { cmdAttempt, cmdResolve } from "./issuekit-attempt.js";
import { cmdRecord } from "./issuekit-record.js";
import { cmdSize } from "./issuekit-size.js";
import { cmdFinding, FINDING_SENTENCE_MAX } from "./issuekit-finding.js";
import { FRAMEWORK_LABELS, syncLabels, printLabelReport } from "./issuekit-labels.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {import("./issuekit-lib.js").GhNode} GhNode */

// ── commands ─────────────────────────────────────────────────────────────────
const ISSUE_TEMPLATE_YML = `name: Bug (issuekit)
description: Structured bug report — agents log attempts below via issuekit
labels: ["bug"]
body:
  - type: textarea
    id: symptom
    attributes:
      label: Symptom (verbatim)
      description: Paste the exact error / behavior, unedited.
    validations: { required: true }
  - type: textarea
    id: repro
    attributes:
      label: Steps to reproduce
  - type: textarea
    id: expected
    attributes:
      label: Expected vs Actual
  - type: input
    id: env
    attributes:
      label: Environment
`;

/** @param {Flags} flags */
function cmdInit(flags) {
  maybeSwitchUser(flags);
  // The labels live where the issues are; `.issuekit.json` `repo` names the CODE repo (#140).
  const { code: repo, issues } = verbRepos(flags);
  console.log(`init: ${issues}${issues === repo ? "" : ` (issues; code repo ${repo})`}`);
  const ok = printLabelReport(syncLabels(issues, FRAMEWORK_LABELS));
  // Do not bind the project to a repo whose label vocabulary the gates cannot use: a written
  // .issuekit.json says "this is set up", and the next stage would believe it.
  if (!ok)
    throw new Error(
      "label setup is incomplete (see BLOCKING above) — .issuekit.json NOT written; fix the labels and re-run `issuekit init`",
    );
  const cfgPath = join(process.cwd(), ".issuekit.json");
  /** @type {Record<string, string>} */
  const cfg = { repo };
  const user = str(flags.user);
  if (user) cfg.ghUser = user;
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + "\n");
  console.log(`  config ✓ ${cfgPath}`);
  if (flags.template) {
    const dir = join(process.cwd(), ".github", "ISSUE_TEMPLATE");
    mkdirSync(dir, { recursive: true });
    const tp = join(dir, "issuekit.yml");
    writeFileSync(tp, ISSUE_TEMPLATE_YML);
    console.log(`  template ✓ ${tp}`);
  }
  console.log('done. Next: `issuekit search "<symptom>"` before touching code.');
}

/** @param {string[]} pos @param {Flags} flags */
function cmdSearch(pos, flags) {
  maybeSwitchUser(flags, { mutating: false });
  const repo = resolveRepo(flags);
  const terms = pos.join(" ").trim();
  if (!terms) throw new Error("search needs terms: issuekit search <terms…>");
  const limit = strOr(flags.limit, "30");
  const args = [
    "search",
    "issues",
    terms,
    "-R",
    repo,
    "--match",
    "title,body,comments",
    "--json",
    "number,title,state,url,labels,updatedAt",
    "--limit",
    String(limit),
  ];
  const state = strOr(flags.state, "all");
  if (state !== "all") args.push("--state", String(state));
  const hits = ghNodes(args);
  console.log(`# ${hits.length} match(es) for "${terms}" in ${repo} [state=${state}]`);
  if (!hits.length) {
    console.log("No prior issues. Proceed (and log your attempt so the next agent sees it).");
    return;
  }
  const topK = flags.full ? hits.length : Math.min(5, hits.length);
  hits.forEach((h, i) => {
    const labs = (h.labels ?? []).map((l) => (typeof l === "string" ? l : l.name)).join(", ");
    const marker = i < topK ? "→" : " ";
    console.log(
      `${marker} #${h.number} [${h.state}] ${h.title}${labs ? `  {${labs}}` : ""}\n    ${h.url}`,
    );
  });
  console.log(`\n── verbatim prior attempts (top ${topK}) ──`);
  for (const h of hits.slice(0, topK)) {
    const issue = ghNode([
      "issue",
      "view",
      String(h.number),
      "-R",
      repo,
      "--json",
      "number,title,state,body,comments",
    ]);
    console.log(`\n#${issue.number} [${issue.state}] ${issue.title}`);
    printAttempts(issue, { full: Boolean(flags.full) });
  }
}

/** @param {Flags} flags */
function cmdLabelsInit(flags) {
  maybeSwitchUser(flags);
  const repo = resolveRepo(flags);
  console.log(`labels: ${repo}`);
  if (!printLabelReport(syncLabels(repo, FRAMEWORK_LABELS)))
    throw new Error("label setup is incomplete (see BLOCKING above)");
}

const HELP = `issuekit — searchable, deterministic GitHub-issue attempt log (standalone; gh + git + node)

  issuekit init [--repo R] [--user U] [--template]
      Per-project setup (run when starting a project): create the framework's labels
      (pipeline, issuekit:*, and the intake's bug, feedback, design), write .issuekit.json,
      optionally drop .github/ISSUE_TEMPLATE/issuekit.yml.

  issuekit search <terms…> [--state all|open|closed] [--limit N] [--full] [--repo R]
      SEARCH FIRST. Finds prior issues (title+body+comments, incl. closed) and prints
      every logged attempt VERBATIM, flagging ⚠ DO-NOT-RETRY (failed) / ✅ KNOWN FIX.

  issuekit attempt <#> --result failed|fixed|partial|blocked
      [--hypothesis ..] [--approach ..] [--touched "a:1,b:2"]
      [--commands .. | --commands-file f|-] [--evidence .. | --evidence-file f|-]
      --conclusion .. [--from-file json|-] [--repo R]
      Log ONE attempt as a templated comment (auto-numbered, provenance footer): fields in,
      the attempt template builds the text; one over its limit is refused (never cut), nothing
      written. --commands-file / --evidence-file are SAVED to .xenomoon/evidence/<owner>__<repo>/<#>/, not
      pasted: the comment carries the path. Inline --commands / --evidence: short only.

  issuekit record <#> --kind screening|triage|waiting|qa|review|proof|contract|prd
      --from-file json|- [--evidence-file f] [--repo R] [--child <name>]
      The ONE writer of a text on an issue: fields as JSON, the template builds the text, one
      over its limit is refused (never cut). screening/triage/prd replace their comment; waiting/
      qa/review/proof add one; contract is the body (a non-contract body is kept in the thread
      first). prd = the PRD link and the acceptance list.
      qa/review name the code repo they judged (code-repo: owner/name): run it in the repo the
      work is in; at a workspace parent of 2+ repos pass --child <name>.
      --evidence-file goes to .xenomoon/evidence/<owner>__<repo>/<#>/; proof works|none removes it.
      A proof with result failed on a closed issue reopens it on GitHub before it is written.
      On the small route: qa/review name the unit test or "none — <why>"; review writes the
      changed-line count itself, and over 20 it needs "sizeNote", one line on the size.

  issuekit size <#> [--base B]
      The issue's changed lines, added plus removed, in every repo of the project: its own
      commits (citing #N, not on the base branch), everything uncommitted, and new files.

  issuekit commit <#> -m "<message>"
      Commit the STAGED fix for an issue: asks the same commit gate the hook uses, commits
      with the (#N) reference, then stamps committed + fixed-pending-deploy (dropping
      needs-deploy). Never pushes — in a project session the publish tool (mcp__ui__publish)
      does, in a plain terminal senior-analyst + push-method. --force overrides a gate ASK
      only, never a DENY.
  issuekit fingerprint                   the content fingerprint the QA and review pass comments carry (\`qa-content:\` / \`review-content:\`)

  issuekit resolve <#> --cause "…" [--fix "…"] [--close] [--label fixed-pending-deploy] [--repo R]
      [--commands-file f] [--evidence-file f]
      A FIXED attempt through the same template (conclusion "ROOT CAUSE (verified): <cause>",
      approach the fix), then the label; the files are saved as for attempt, not pasted.
      --close: an issue with a flow on the board closes at Proof (before it: refused, nothing written).
  issuekit new --title "…" --from-file json|- [--label a,b] [--force] [--repo R]
      File an issue: the body is built from the intake fields (whatHappened, expected,
      steps, area, env). Title: one line, at most 120 characters. Over a limit: refused.
      A missing bug, feedback or design label is created first; an unknown label is refused.
  issuekit show <#> [--repo R] [--piece contract|design|plan|proof|triage|screening|prd | --digest [--lane L] [--cap N] [--full]]
      --piece = exactly one piece, whole, never capped: contract (the issue body), design
      (the marked Design comment, else the newest old ANALYSIS comment), plan (the marked
      Plan, else the newest old PLAN comment), proof (the newest marked Proof), triage (the
      marked Triage, else the newest old Triage comment), screening (the marked Screening),
      prd (the marked PRD comment, else the old **PRD:** line of the body).
      Not with --digest or --lane.
      --digest = the thread as a stage reads it, ONE deterministic shape: labels, body, the
      NEWEST comment per lane (triage/analysis/review+external review/qa), attempts
      flagged — each capped head+tail (spec fields sit at the END). --lane picks one lane.
      Use it instead of raw \`gh issue view … --json comments\` dumps (token-audit issue-digest).
  issuekit patch <#> [--title ..] [--add-label a,b] [--remove-label a,b]
      Title and labels only. The body: record --kind contract (or prd).
      --add-label creates a missing label of the framework's list first (e.g. design).
  issuekit close <#|issue address> [--reason completed|"not planned"]
      No comment: a result is record --kind proof, a root cause is resolve. An issue with a flow
      on the board closes at Proof; before Contract, or as "not planned", it closes at once.
  issuekit labels-init [--repo R]
      Create every missing label of the framework's list, bug, feedback and design included.
  issuekit finding add <index#> --id <id> --verdict fix-now|later --line "<one sentence>"
  issuekit finding list <index#>
  issuekit finding done <index#> --id <id> --record findings/<slug>
      The open findings: one line each between two markers of the index issue's body (add
      makes the markers at the end when missing). add refuses a known id (any case), a line
      break, a sentence over ${FINDING_SENTENCE_MAX} characters; done refuses unless
      docs/library/findings/<slug>.md exists and carries x-xenomoon-held-by (library-records.js
      new … --held-by …). A body changed while the command ran is not written.

  BRANCH & PR — the convention lives in the tool; agents pass a number, never raw gh:
  issuekit branch <#>                    create the issue's work branch server-side from the
                                         pull-request target of the way (develop or main)
  issuekit branch update <#>             the branch needs the base and has no PR yet: merge the
                                         base into issue N's branch LOCALLY, in its tree; same
                                         checks as pr update --resolve (an open PR: use that);
                                         refused under How far "no commit"; commits, pushes nothing
  issuekit branch update <#> --upstream  take the recorded base repo's update into the tree and
                                         stop before the commit; prints what review reads (our
                                         side only); then issuekit commit <#>; pushes nothing
  issuekit branch sync <name>            move a stale LOCAL branch to origin (safe; no reset,
                                         refuses when checked out; reflog keeps the old sha)
  issuekit branch contained <name>       content-evidence containment verdict (squash-safe;
                                         per-file two-dot diffs — cherry/--merged lie)
  issuekit cleanup [--apply] [--base B]  list every leftover of this repo (worktrees, local and
                                         origin branches), each merged (content proof of its exact
                                         commit vs main; --base names main only when no way of
                                         working is recorded), not merged, or kept: <reason>; names a
                                         repo whose delete_branch_on_merge is off. --apply removes,
                                         no prompt, ONLY proven local branches + clean worktrees;
                                         never a remote branch, never the worktree it runs in
                                         (run it from the main checkout). Works from any worktree.
  issuekit worktree <issue#> [--branch <existing>]
                                         where issue N is built. Built in worktrees: fetch, then a
                                         sibling worktree <main>-<N> of the MAIN checkout on a new
                                         issue branch from origin/<base>; prints the path, branch
                                         and base sha, lists the main checkout's dirty entries as
                                         an FYI; refuses when the path or the branch exists (use
                                         --branch). --branch <existing>: the same place on an
                                         existing branch, any way of working; refused for a
                                         local-only branch not named for N (prints the rename); a
                                         branch that follows a base (main, master, develop) loses
                                         that link first and says so. Not built in
                                         worktrees: prints the main checkout, refusing when it is
                                         dirty or behind (git pull --ff-only). Never stashes,
                                         resets, pulls or switches the main checkout.
  issuekit worktree <issue#> --at <sha>  Proof: a detached worktree <main>-<N>-proof at that
                                         commit (fetches origin when the clone lacks it); refused
                                         with --branch, for a sha that is not a commit, or when
                                         the folder exists. A helper agent deletes it as its
                                         last step, also on an early stop: git worktree
                                         remove --force (proof folders only).
  issuekit pr <issue#>                   open PR branch→base; "Refs #N" body, never Closes
  issuekit pr update <PR#> [--rebase]    merge base into the PR branch SERVER-SIDE — re-fires
                                         checks, touches nothing local (stale-PR command)
  issuekit pr update <PR#> --resolve     the PR conflicts: merge base into the PR branch LOCALLY,
                                         in the worktree of its head branch; library indexes are
                                         generated again, other conflicts are listed (resolve,
                                         git add, run it again); commits the merge, pushes nothing
  issuekit pr merge <PR#> [--method m] [--when-green] [--expect-head sha]
                                         --expect-head: GitHub's head and the passing review must be that commit
                                         merge (default squash) + delete head AT merge;
                                         --when-green gates first: OPEN + no conflicts +
                                         every check SUCCESS/NEUTRAL/SKIPPED, else exit 1
                                         listing the blockers (nothing merged)
  issuekit pr retarget <PR#> --base B    change base (prints the no-checks-fired follow-up)
  issuekit promote [--from A] [--to B]   server-side merge develop → main, only under
                                         pr-into-develop (defaults from the waysOfWorking block);
                                         conflict → exit 1, resolve via PR
  issuekit push-check [branch] [--remote R] [--set-upstream] [--issue N]
                                         the push gate in ONE call (the publish tool runs it in a
                                         project session, push-method in a plain terminal): tree (dirty = flagged,
                                         untouched), upstream, fast-forward, each (#N)'s labels +
                                         newest QA/REVIEW verdict, PR checks / last run, target.
                                         STOP → exit 1 naming the owning stage; PASS → prints the
                                         bare \`git push\` to run next. Never pushes (gates must see it).
                                         A red rollup whose commit is a strict ANCESTOR of the tip
                                         being pushed is a FLAG, not a STOP (the red is already-
                                         published code and the push re-fires CI); red AT the tip,
                                         or unrelated, still STOPs. No override flag exists.
  issuekit security-review [branch]     Claude Code /security-review of exactly the branch's commit
                                         (default HEAD) against its target; saves the private file
                                         <git dir>/xenomoon-security/<commit>.json (0600). Every push
                                         asks for it: an unreviewed code commit or an open high
                                         finding refuses the push (#255)
      … --finding <id> --reason "<why>"  the reason that lets one high finding go out
      … --owner-yes <full commit>        the owner's yes to review more than 50 parts, for
                                         exactly that commit (#345)
  issuekit deploy-check [--workflow W] [--branch B]
                                         last COMPLETED deploy run's conclusion; fails on
                                         non-success; never polls in-flight. Merged ≠ done.
  issuekit deploy-check <issue#> [--workflow W] [--branch B]
                                         was the issue's landing commit deployed: ✓ with the
                                         run that deployed it (exit 0); waiting, failed, not
                                         landed yet or GitHub unreadable → exit 1. Deploy jobs:
                                         deployJobs in .issuekit.json, else names "deploy…".

  FRAMEWORK FIX — a bound install (a framework checkout that runs projects) refuses commits
  and pushes on main. A project session never changes the framework: it files an issue with
  the File card (mcp__ui__pass with no command). These verbs are for the owner's own
  terminal and refuse an agent; one fix at a time:
  issuekit framework-fix start <issue> [slug]  on the framework checkout this script lives in (not
                                         the cwd): from main with nothing staged, create and
                                         switch to fix/<slug>; refuses while another fix branch
                                         is checked out (names it and its open PR), on a slug
                                         naming a known project, or on an unbound checkout
  issuekit framework-fix submit --files <a,b> -m "<msg>"
                                         on the fix branch: stage ONLY the named files (comma-
                                         separated or repeated, relative to the checkout) and
                                         commit them through the checkout's own hooks; refuses on
                                         main, with something already staged, or on a missing or
                                         outside path, or when a file the commit hook stages
                                         (README.md, …) has unnamed local changes; a
                                         commit holding an unnamed file is taken back, every
                                         working-tree change kept
      … --title "<t>" --body "<b>"       then publish: name-check the branch, its commit
                                         messages not on <remote>/main, title and body; push the
                                         branch (never main, hooks run); open the PR with label
                                         spine, or let the push update the open one. --title and
                                         --body are required for a branch's first publish.
                                         Merges nothing: the PR waits for the owner
  issuekit framework-fix submit --title "<t>" --body "<b>"
                                         without --files and -m: publish the branch's commits
                                         only (the re-run after a failed push or PR create)

  .issuekit.json keys: repo, ghUser, branchPrefix, mergeMethod, deployWorkflow (base and
  prodBranch are ignored: branch names come from the waysOfWorking block).
  Repo resolves: --repo > .issuekit.json > current git repo. Optional --user runs
  \`gh auth switch\`. NEVER uses \`rtk gh\` (it truncates labels) — raw gh only.`;

// ── dispatch ─────────────────────────────────────────────────────────────────

/** Verbs that act on a specific gh account before they touch anything. */
const SWITCHES_USER = new Set(["patch", "close", "promote", "deploy-check", "cleanup"]);

/** @type {Record<string, (pos: string[], flags: Flags) => void | Promise<void>>} */
const COMMANDS = {
  init: (_pos, flags) => {
    cmdInit(flags);
  },
  commit: (pos, flags) => {
    cmdCommit(pos[0] ?? "", flags);
  },
  fingerprint: () => {
    cmdFingerprint();
  },
  search: (pos, flags) => {
    cmdSearch(pos, flags);
  },
  attempt: (pos, flags) => {
    cmdAttempt(pos, flags);
  },
  resolve: (pos, flags) => {
    cmdResolve(pos, flags);
  },
  new: (pos, flags) => {
    cmdNew(pos, flags);
  },
  show: (pos, flags) => {
    cmdShow(pos, flags);
  },
  record: (pos, flags) => {
    cmdRecord(pos, flags);
  },
  size: (pos, flags) => {
    cmdSize(pos, flags);
  },
  patch: (pos, flags) => {
    cmdPatch(pos[0] ?? "", flags);
  },
  close: (pos, flags) => {
    cmdClose(pos[0] ?? "", flags);
  },
  branch: (pos, flags) => {
    // `contained` lives in issuekit-cleanup.js, which imports plumb; plumb's cmdBranch
    // routes the rest, so neither module imports the other in a cycle.
    const [a, b] = pos;
    if (a === "contained") {
      maybeSwitchUser(flags);
      cmdBranchContained(b ?? "", flags);
      return;
    }
    cmdBranch(pos, flags);
  },
  cleanup: async (_pos, flags) => {
    await cmdCleanup(flags);
  },
  worktree: (pos, flags) => {
    cmdWorktree(pos, flags);
  },
  pr: (pos, flags) => {
    cmdPr(pos, flags);
  },
  promote: (_pos, flags) => {
    cmdPromote(flags);
  },
  "deploy-check": async (pos, flags) => {
    await cmdDeployCheck(flags, pos[0]);
  },
  "push-check": (pos, flags) => {
    cmdPushCheck(pos, flags);
  },
  "security-review": async (pos, flags) => {
    await cmdSecurityReview(pos, flags);
  },
  "framework-fix": (pos) => {
    cmdFrameworkFix(pos);
  },
  "labels-init": (_pos, flags) => {
    cmdLabelsInit(flags);
  },
  finding: (pos, flags) => {
    cmdFinding(pos, flags);
  },
};

async function main() {
  const [, , sub, ...rest] = process.argv;
  const { pos, flags } = parseArgs(rest);
  if (!sub || sub === "--help" || sub === "help" || flags.help) {
    console.log(HELP);
    return;
  }
  const command = COMMANDS[sub];
  if (!command) {
    console.error(`Unknown command: ${sub}\n`);
    console.log(HELP);
    process.exit(2);
  }
  try {
    refusePrefix(flags); // gone from every verb (#197)
    enterProjectIdentity(sub, flags); // the binding first: before any flag or verb (#140)
    enterVerbIssue(sub, pos, flags); // a repo key: its number to the verb, its home beside (#265)
    if (SWITCHES_USER.has(sub)) maybeSwitchUser(flags);
    await command(pos, flags);
  } catch (e) {
    console.error(`issuekit: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

await main();
