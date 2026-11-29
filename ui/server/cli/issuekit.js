#!/usr/bin/env node
// issuekit — deterministic, searchable GitHub-issue attempt log for agents.
//
// Standalone. No shared infra, no Lambda, no AWS. Deps: `gh` + git + Node only.
// Every write lands as a comment/issue on GitHub (the "conversation"); every
// attempt uses a fixed template with stable `<!-- issuekit:attempt -->` markers so
// later runs can SEARCH what was already tried and never repeat a failed approach.
//
// Branch/PR plumbing lives in issuekit-plumb.js; shared helpers in issuekit-lib.js.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  str,
  strOr,
  gh,
  ghNode,
  ghNodes,
  parseArgs,
  resolveRepo,
  maybeSwitchUser,
  tmpFile,
} from "./issuekit-lib.js";
import { cmdBranch, cmdPr, cmdPromote, cmdDeployCheck } from "./issuekit-plumb.js";
import { cmdCommit, cmdFingerprint } from "./issuekit-commit.js";
import { cmdPushCheck } from "./issuekit-push.js";
import { cmdFrameworkFix } from "./issuekit-framework.js";
import { cmdShow, printAttempts } from "./issuekit-show.js";
import { cmdAttempt, cmdResolve } from "./issuekit-attempt.js";
import { cmdRecord } from "./issuekit-record.js";
import {
  PIPELINE_LABELS,
  ISSUEKIT_LABELS,
  syncLabels,
  printLabelReport,
} from "./issuekit-labels.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {import("./issuekit-lib.js").GhNode} GhNode */

// ── templates ────────────────────────────────────────────────────────────────
/** @param {string} [symptom] */
function renderIssueBody(symptom) {
  return `<!-- issuekit:issue v1 -->
## Symptom (verbatim)
${(symptom ?? "").trim() || "—"}
## Repro
1.
## Expected vs Actual
## Environment
<!-- issuekit:attempts-below -->
`;
}

// `--body-file` / `--symptom-file`: read the named file, or stdin when the value is "-".
/** @param {string | boolean | undefined} val */
function readMaybeFile(val) {
  if (val === undefined) return undefined;
  if (val === "-") return readFileSync(0, "utf8");
  return readFileSync(String(val), "utf8");
}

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
  const repo = resolveRepo(flags);
  console.log(`init: ${repo}`);
  const ok = printLabelReport(syncLabels(repo, [...PIPELINE_LABELS, ...ISSUEKIT_LABELS]));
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

/** @param {string[]} pos @param {Flags} flags */
function cmdNew(pos, flags) {
  maybeSwitchUser(flags);
  const repo = resolveRepo(flags);
  const title = strOr(flags.title, pos.join(" ").trim());
  if (!title) throw new Error('new needs --title "<title>"');
  // dedup: search open issues for the title
  const dup = ghNodes([
    "search",
    "issues",
    title,
    "-R",
    repo,
    "--state",
    "open",
    "--match",
    "title",
    "--json",
    "number,title,url",
    "--limit",
    "5",
  ]);
  if (dup.length && !flags.force) {
    console.log("Possible duplicate open issue(s) — pass --force to create anyway:");
    for (const d of dup) console.log(`  #${d.number} ${d.title}\n    ${d.url}`);
    process.exit(2);
  }
  // `--body-file` supplies the WHOLE body; `--symptom-file` supplies just the symptom and gets
  // issuekit's attempt-log template around it. Callers that own their own issue shape — intake,
  // which files feedback in the project's own format — need the former, or they would have to
  // create and then immediately patch the body they meant to write.
  const wholeBody = readMaybeFile(flags["body-file"]);
  const symptom = readMaybeFile(flags["symptom-file"]) ?? "";
  const p = tmpFile("new", wholeBody ?? renderIssueBody(symptom));
  const args = ["issue", "create", "-R", repo, "--title", title, "--body-file", p];
  if (flags.label) for (const l of String(flags.label).split(",")) args.push("--label", l.trim());
  const r = gh(args);
  console.log(`created: ${r.out}`);
}

/** @param {Flags} flags */
function cmdLabelsInit(flags) {
  maybeSwitchUser(flags);
  const repo = resolveRepo(flags);
  console.log(`labels: ${repo}`);
  if (!printLabelReport(syncLabels(repo, [...PIPELINE_LABELS, ...ISSUEKIT_LABELS])))
    throw new Error("label setup is incomplete (see BLOCKING above)");
}

// patch <#>: issue edits (title/body/labels) through the tool, not raw gh.
/** @param {string | number} num @param {Flags} flags */
function cmdPatch(num, flags) {
  const repo = resolveRepo(flags);
  if (!num) throw new Error("patch needs an issue number");
  const args = ["issue", "edit", String(num), "-R", repo];
  if (flags.title) args.push("--title", String(flags.title));
  if (flags["body-file"] !== undefined)
    args.push("--body-file", flags["body-file"] === "-" ? "-" : String(flags["body-file"]));
  for (const l of (str(flags["add-label"]) ?? "").split(",").filter(Boolean))
    args.push("--add-label", l.trim());
  for (const l of (str(flags["remove-label"]) ?? "").split(",").filter(Boolean))
    args.push("--remove-label", l.trim());
  if (args.length === 5)
    throw new Error("patch needs at least one of --title --body-file --add-label --remove-label");
  gh(args, flags["body-file"] === "-" ? { input: readFileSync(0, "utf8") } : {});
  console.log(`patched ✓ #${num}`);
}

// close <#>: plain close (use `resolve --close` when there is a verified root cause).
/** @param {string | number} num @param {Flags} flags */
function cmdClose(num, flags) {
  const repo = resolveRepo(flags);
  if (!num) throw new Error("close needs an issue number");
  const args = ["issue", "close", String(num), "-R", repo];
  if (flags.comment) args.push("--comment", String(flags.comment));
  gh(args);
  console.log(`closed ✓ #${num}`);
}

const HELP = `issuekit — searchable, deterministic GitHub-issue attempt log (standalone; gh + git + node)

  issuekit init [--repo R] [--user U] [--template]
      Per-project setup (run when starting a project): create issuekit:* labels,
      write .issuekit.json, optionally drop .github/ISSUE_TEMPLATE/issuekit.yml.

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

  issuekit record <#> --kind screening|triage|waiting|qa|review|proof|contract
      --from-file json|- [--evidence-file f] [--repo R]
      The ONE writer of a text on an issue: fields as JSON, the template builds the text, one
      over its limit is refused (never cut). screening/triage replace their comment; waiting/
      qa/review/proof add one; contract is the body (a non-contract body is kept in the thread
      first). --evidence-file goes to .xenomoon/evidence/<owner>__<repo>/<#>/; proof works|none removes it.

  issuekit commit <#> -m "<message>"
      Commit the STAGED fix for an issue: asks the same commit gate the hook uses, commits
      with the (#N) reference, then stamps committed + fixed-pending-deploy (dropping
      needs-deploy). Never pushes — the push stage does. --force overrides a gate ASK only,
      never a DENY.
  issuekit fingerprint                   the content fingerprint the QA and review pass comments carry (\`qa-content:\` / \`review-content:\`)

  issuekit resolve <#> --cause "…" [--fix "…"] [--close] [--label fixed-pending-deploy] [--repo R]
      [--commands-file f] [--evidence-file f]
      A FIXED attempt through the same template (conclusion "ROOT CAUSE (verified): <cause>",
      approach the fix), then the label; the files are saved as for attempt, not pasted.
  issuekit new --title "…" [--body-file f|-] [--symptom-file f|-] [--label a,b] [--force] [--repo R]
  issuekit show <#> [--repo R] [--piece contract|design|plan|proof|triage|screening | --digest [--lane L] [--cap N] [--full]]
      --piece = exactly one piece, whole, never capped: contract (the issue body), design
      (the marked Design comment, else the newest old ANALYSIS comment), plan (the marked
      Plan, else the newest old PLAN comment), proof (the newest marked Proof), triage (the
      marked Triage, else the newest old Triage comment), screening (the marked Screening).
      Not with --digest or --lane.
      --digest = the thread as a stage reads it, ONE deterministic shape: labels, body, the
      NEWEST comment per lane (triage/analysis/review+external review/qa), attempts
      flagged — each capped head+tail (spec fields sit at the END). --lane picks one lane.
      Use it instead of raw \`gh issue view … --json comments\` dumps (token-audit issue-digest).
  issuekit patch <#> [--title ..] [--body-file f|-] [--add-label a,b] [--remove-label a,b]
  issuekit close <#> [--comment "…"]
  issuekit labels-init [--repo R]

  BRANCH & PR — the convention lives in the tool; agents pass a number, never raw gh:
  issuekit branch <#> [--prefix fix]     create the issue's work branch server-side from base
  issuekit branch sync <name>            move a stale LOCAL branch to origin (safe; no reset,
                                         refuses when checked out; reflog keeps the old sha)
  issuekit branch contained <name>       content-evidence containment verdict (squash-safe;
                                         per-file two-dot diffs — cherry/--merged lie)
  issuekit branch prune [--apply]        dry-run dead-branch list; --apply deletes ONLY the proven
  issuekit pr <issue#>                   open PR branch→base; "Refs #N" body, never Closes
  issuekit pr update <PR#> [--rebase]    merge base into the PR branch SERVER-SIDE — re-fires
                                         checks, touches nothing local (stale-PR command)
  issuekit pr merge <PR#> [--method m] [--when-green]
                                         merge (default squash) + delete head AT merge;
                                         --when-green gates first: OPEN + no conflicts +
                                         every check SUCCESS/NEUTRAL/SKIPPED, else exit 1
                                         listing the blockers (nothing merged)
  issuekit pr retarget <PR#> --base B    change base (prints the no-checks-fired follow-up)
  issuekit promote [--from A] [--to B]   server-side merge integration → prod lane
                                         (defaults: base → prodBranch from .issuekit.json);
                                         conflict → exit 1, resolve via PR
  issuekit push-check [branch] [--remote R] [--set-upstream]
                                         the push STAGE's gate in ONE call: tree (dirty = flagged,
                                         untouched), upstream, fast-forward, each (#N)'s labels +
                                         newest QA/REVIEW verdict, PR checks / last run, target.
                                         STOP → exit 1 naming the owning stage; PASS → prints the
                                         bare \`git push\` to run next. Never pushes (gates must see it).
                                         A red rollup whose commit is a strict ANCESTOR of the tip
                                         being pushed is a FLAG, not a STOP (the red is already-
                                         published code and the push re-fires CI); red AT the tip,
                                         or unrelated, still STOPs. No override flag exists.
  issuekit deploy-check [--workflow W] [--branch B]
                                         last COMPLETED deploy run's conclusion; fails on
                                         non-success; never polls in-flight. Merged ≠ done.

  FRAMEWORK FIX — a bound install (a framework checkout that runs projects) refuses commits
  and pushes on main; a session fixes the framework through this, one fix at a time:
  issuekit framework-fix start <slug>    on the framework checkout this script lives in (not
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
                                         (README.md, LEDGER.md, …) has unnamed local changes; a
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

  .issuekit.json keys: repo, ghUser, base, branchPrefix, mergeMethod, deployWorkflow, prodBranch.
  Repo resolves: --repo > .issuekit.json > current git repo. Optional --user runs
  \`gh auth switch\`. NEVER uses \`rtk gh\` (it truncates labels) — raw gh only.`;

// ── dispatch ─────────────────────────────────────────────────────────────────

/** Verbs that act on a specific gh account before they touch anything. */
const SWITCHES_USER = new Set(["patch", "close", "promote", "deploy-check"]);

/** @type {Record<string, (pos: string[], flags: Flags) => void>} */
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
  patch: (pos, flags) => {
    cmdPatch(pos[0] ?? "", flags);
  },
  close: (pos, flags) => {
    cmdClose(pos[0] ?? "", flags);
  },
  branch: (pos, flags) => {
    cmdBranch(pos, flags);
  },
  pr: (pos, flags) => {
    cmdPr(pos, flags);
  },
  promote: (_pos, flags) => {
    cmdPromote(flags);
  },
  "deploy-check": (_pos, flags) => {
    cmdDeployCheck(flags);
  },
  "push-check": (pos, flags) => {
    cmdPushCheck(pos, flags);
  },
  "framework-fix": (pos) => {
    cmdFrameworkFix(pos);
  },
  "labels-init": (_pos, flags) => {
    cmdLabelsInit(flags);
  },
};

function main() {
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
    if (SWITCHES_USER.has(sub)) maybeSwitchUser(flags);
    command(pos, flags);
  } catch (e) {
    console.error(`issuekit: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

main();
