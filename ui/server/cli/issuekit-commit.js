// issuekit commit — the pipeline's commit stage, as a TOOL.
//
// Three layers own this stage and none of them replaces the others:
//   the TOOL (here) performs the commit and the bookkeeping that follows it, in one call;
//   the HOOK (plugin/hooks/commit-gate.sh) judges any commit, including one typed by hand;
//   the SKILL carries the method — when a commit is earned, what belongs in the message.
//
// The verdict is NOT re-implemented here. This calls the same gate script the hook calls, with the
// command it is about to run, and obeys the answer. One implementation of "is this green", so the
// tool and the hook can never disagree — which is the failure mode a second copy would guarantee.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run, gh, git, folderRepo, maybeSwitchUser, str, findConfig, projectGithub, verbRepos, codeFolder, issueKeyOf } from "./issuekit-lib.js"; // prettier-ignore
import { citesIssue, issueKeysIn, issueRefsIn, renderIssueRef } from "../../lib/github-context.js";
import { foreignIssueRefWhy } from "../../lib/shell-read.cmd.js";
import { checkCommitIdentity } from "../../lib/git-identity.js";
import { readGitFacts } from "../../lib/git-identity.facts.js";
import { commitPlan } from "./issuekit-commit.split.js";
import { commitRuleWhy } from "./commit-rule.js";
import { howFarCommitRefusal } from "./issuekit-commit.howfar.js";
import { hookRunnable } from "./install-main-guard.js";
import { listLabels } from "./issuekit-labels.js";
import { frameworkPluginDir } from "../core/project-domain.js";
import { updateCommitted, updateToCommit } from "./issuekit-plumb.branch-update.upstream.js";
import { withBaseMark } from "./base-repo.js";
import { withTurnSync } from "./repo-turn.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {import("../../lib/github-context.js").IssueRefForm} IssueRefForm */

/** Path of a script in plugin/hooks, built from this file's own location. @param {string} name */
const hookScript = (name) =>
  path.join(
    frameworkPluginDir(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..")),
    "hooks",
    name,
  );

const GATE = hookScript("commit-gate.sh");
const FINGERPRINT = hookScript("tree-fingerprint.sh");
/** The longest override reason, in characters, on one line. */
export const REASON_MAX = 300;

/**
 * The message as committed: the issue reference (`(#num)`, or `(issue num)` in the `words` form)
 * counts only in the subject (the first line). A subject without it gets it at its end; the body
 * is kept as it is.
 * `num`: the issue number, or a repo key `x#N` (#265), cited `(x#N)`.
 * @param {string} message @param {string} num @param {IssueRefForm} [form] @returns {string}
 */
export function withSubjectIssue(message, num, form = "hash") {
  const ref = renderIssueRef(num, form);
  const nl = message.indexOf("\n");
  const subject = nl === -1 ? message : message.slice(0, nl);
  if (citesIssue(subject, num, form)) return message;
  const rest = nl === -1 ? "" : message.slice(nl);
  // A CR of a CRLF line end and trailing spaces stay out of the way of the reference.
  return `${subject.replace(/\s+$/, "")} ${ref}${rest}`;
}

/** How a message names the issue: `#56`, or `issue 56` where `#56` would mean the code repo's; a
 * repo key as it is (`x#56`). @param {string} num @param {IssueRefForm} form */
const issueName = (num, form) => (isKey(num) ? num : form === "words" ? `issue ${num}` : `#${num}`);

/** @param {string | number} num */
const isKey = (num) => String(num).includes("#");

/** The issues a subject cites: their numbers (issueRefsIn), as today; for a repo key `x#N` (#265)
 * the keys too (issueKeysIn). @param {string} subject @param {string} num @param {IssueRefForm} form */
const citedIn = (subject, num, form) =>
  isKey(num) ? issueKeysIn(subject, form) : issueRefsIn(subject, form);

/**
 * The message `cmdCommit` commits, or a refusal. The subject is the first non-blank line: leading
 * blank lines go, because git's cleanup would strip them and make a later line the subject
 * (git-commit(1) `--cleanup`: "strip"/"whitespace" strip leading empty lines). A message that
 * breaks the commit rule (`commitRuleWhy`, commit-rule.js) is refused with its reason. A subject starting
 * with `#` is refused: under `commit.cleanup=strip` (git-config(1) `commit.cleanup`) git drops it
 * as commentary, and the `(#N)` with it. Only the subject counts: a different `(#M)` there is
 * refused; one in the body is kept. In the `words` form the WHOLE message as committed is judged
 * (`foreignIssueRefWhy`, shell-read.cmd.js), with `issuesRepo`: a reference GitHub resolves in the
 * code repo, in the subject or the body, is refused with its reason.
 * @param {string} message @param {string} num @param {IssueRefForm} [form]
 * @param {string} [issuesRepo] the repo issuekit labels (verbRepos `issues`) @returns {string}
 */
export function commitMessage(message, num, form = "hash", issuesRepo = "") {
  const ref = renderIssueRef(num, form);
  const trimmed = message.replace(/^(?:[ \t]*\r?\n)+/, "");
  const subject = trimmed.split("\n")[0] ?? "";
  if (!subject.trim()) throw new Error("commit needs a message with a subject line");
  const ruled = commitRuleWhy(trimmed);
  if (ruled) throw new Error(ruled);
  if (subject.startsWith("#"))
    throw new Error(
      `the subject starts with "#" ("${subject}"); git can drop such a line as a comment, and ` +
        `the ${ref} with it. Start the subject with text.`,
    );
  if (form === "words") {
    const why = foreignIssueRefWhy(withSubjectIssue(trimmed, num, form), issuesRepo);
    if (why) throw new Error(`the commit message cannot be committed: ${why}`);
  }
  const want = isKey(num) ? num : String(Number(num));
  const wrong = citedIn(subject, num, form).filter((c) => c !== want);
  if (wrong.length)
    throw new Error(
      `the subject cites ${wrong.map((c) => renderIssueRef(c, form)).join(", ")} but you asked to commit ${issueName(num, form)}. ` +
        "The gate would judge one issue while the labels landed on another — commit the issue the " +
        "message is about, or fix the message.",
    );
  return withSubjectIssue(trimmed, num, form);
}

/**
 * The git argv of the commit. `--cleanup=whitespace` is explicit so a repo's `commit.cleanup`
 * cannot strip `#` lines from the message (git-config(1) `commit.cleanup`).
 * @param {string} full @returns {string[]}
 */
export const commitArgs = (full) => ["commit", "--cleanup=whitespace", "-m", full];

/**
 * The payload the gate reads: the hook's shape plus `xenomoon_issue`, the issue number given
 * directly, so the gate parses nothing from the command on this path; a repo key `x#N` (#265) goes
 * as its text, which the gate reads at its home.
 * @param {string} command @param {string} num @param {string} cwd
 * @returns {{ tool_input: { command: string }, cwd: string, xenomoon_issue: number | string }}
 */
export function gatePayload(command, num, cwd) {
  return { tool_input: { command }, cwd, xenomoon_issue: isKey(num) ? num : Number(num) };
}

/**
 * Ask the commit gate about a command, exactly as the hook would, with the issue number.
 * @param {string} command @param {string} num @param {string} cwd the commit folder
 * @returns {{ decision: string, reason: string }}
 */
function askGate(command, num, cwd) {
  if (!existsSync(GATE)) return { decision: "missing", reason: `no commit gate at ${GATE}` };
  // The hook finds the repo of the commit from the payload's cwd, as it does for a real tool call.
  const payload = JSON.stringify(gatePayload(command, num, cwd));
  const r = run("bash", [GATE], { input: payload, allowFail: true, cwd });
  // A gate that could not run is not a gate that said yes. Every command this function is asked
  // about IS a commit (cmdCommit built it), so silence means the gate broke — bash missing, jq
  // missing, an early exit — and the commit waits for a human rather than proceeding unchecked.
  if (!r.out)
    return {
      decision: "ask",
      reason: `the commit gate produced no decision (exit ${r.status}${r.err ? `: ${r.err}` : ""}) — it may be broken or missing a dependency`,
    };
  try {
    /** @type {unknown} */
    const raw = JSON.parse(r.out);
    const out =
      /** @type {{ hookSpecificOutput?: { permissionDecision?: string, permissionDecisionReason?: string } }} */ (
        raw && typeof raw === "object" ? raw : {}
      );
    return {
      decision: out.hookSpecificOutput?.permissionDecision ?? "ask",
      reason: out.hookSpecificOutput?.permissionDecisionReason ?? "",
    };
  } catch {
    return { decision: "ask", reason: `gate output was unreadable: ${r.out.slice(0, 200)}` };
  }
}

/**
 * `issuekit fingerprint` — print the content fingerprint of the current folder's repo, the id the
 * QA and review pass comments carry. Local only: no repo resolution, no gh, no network.
 */
export function cmdFingerprint() {
  const r = run("bash", [FINGERPRINT, process.cwd()], { allowFail: true });
  if (r.status !== 0 || !r.out)
    throw new Error(r.err || r.out || `tree-fingerprint.sh failed (exit ${r.status})`);
  console.log(r.out);
}

/**
 * An ASK is a question for a human. Proceeding anyway is allowed ONLY when someone decided to, and
 * only with a reason recorded on the issue first — an override that leaves no trace is
 * indistinguishable from a gate that never ran, and an interrupted run must leave the
 * justification rather than a silent commit.
 * The reason, trimmed of spaces, is required and is one line (no CR or LF anywhere) of at most
 * REASON_MAX code points; any other is refused before anything is posted or committed. `ghFn`: the gh runner (a seam of the tests).
 * @param {string} repo @param {string} num @param {Flags} flags @param {string} decision @param {string} reason
 * @param {typeof gh} [ghFn]
 */
export function recordOverrideOrRefuse(repo, num, flags, decision, reason, ghFn = gh) {
  // Trimmed of spaces first (a reason of only spaces is no reason). Line ends are NOT trimmed:
  // a CR or LF anywhere, a trailing one too, is refused below as more than one line.
  const why = str(flags.reason)?.replace(/^[^\S\r\n]+|[^\S\r\n]+$/g, "");
  if (!flags.force || !why)
    throw new Error(
      `the commit gate did not clear this commit (${decision}):\n  ${reason}\n` +
        "A human decides this one. Re-run the stage that is missing, or — if they have decided to\n" +
        'proceed anyway — record why: --force --reason "<who decided, and on what basis>" ' +
        "(a reason is required; one of only spaces is none). Nothing was posted or committed.",
    );
  const n = [...why].length;
  const lines = /[\r\n]/.test(why);
  if (lines || n > REASON_MAX)
    throw new Error(
      `the --reason is ${lines ? "more than one line" : `${n} characters long`}, over the limit of one line of ${REASON_MAX} characters: shorten it to who decided and on what basis, and run it again. Nothing was posted or committed.`,
    );
  const noted = ghFn(
    [
      "issue",
      "comment",
      String(num),
      "-R",
      repo,
      "--body",
      `## ⚠️ COMMIT GATE OVERRIDDEN\n\n**Gate said:** ${decision} — ${reason}\n**Reason given:** ${why}\n\n*issuekit commit --force*`,
    ],
    { allowFail: true },
  );
  if (noted.status !== 0)
    throw new Error(
      `could not record the override on #${num} (${noted.err || "gh failed"}) — refusing to commit.\n` +
        "An override nobody can find later is worse than the gate it skipped.",
    );
  console.log(`override recorded on #${num}: ${why}`);
}

/**
 * Refuse a commit whose labels would land on another repo than the one the gate judges. The gate
 * reads the issue with gh in the commit folder, so labels and override records must go to that
 * same repo; a folder gh cannot place is refused too, since the gate could not read the issue.
 * In a project whose issues live in another repo (#140) the folder must be the CODE repo, and
 * the message names both.
 * @param {string} target the project's code repo (verbRepos `code`; the labelled repo when one)
 * @param {{ repo: string, err: string }} here the commit folder's repo (folderRepo)
 * @param {string} [issues] the repo issuekit labels (verbRepos `issues`), default `target`
 */
export function assertSameRepo(target, here, issues = target) {
  const fix = `run \`issuekit commit\` from a checkout of ${target} (or drop --repo / fix .issuekit.json)`;
  const two = issues.toLowerCase() !== target.toLowerCase();
  if (!here.repo)
    throw new Error(
      `cannot tell the GitHub repo of this folder (${here.err}), so the commit gate could not read the issue either — refusing to commit.\n  ${two ? `The code repo is ${target} (issues in ${issues})` : `Labels would go to ${target}`}: ${fix}.`,
    );
  if (here.repo.toLowerCase() === target.toLowerCase()) return;
  if (two)
    throw new Error(
      `this folder is a checkout of ${here.repo}, but this project's code repo is ${target} (its issues live in ${issues}). Refusing to commit.\n  ${fix}.`,
    );
  throw new Error(
    `this folder is a checkout of ${here.repo}, but the labels would go to ${target} — the gate would judge ${here.repo}'s issue, not ${target}'s. Refusing to commit.\n  ${fix}.`,
  );
}

/** Refuse, before git runs, a commit whose author or committer email is not the project's
 * `commitEmail` (#140): the same rule as the git-identity hook (`checkCommitIdentity`), read with
 * this folder's git config (`readGitFacts`) and `env`. No `github` block: nothing to check.
 * @param {string} cwd @param {{ commitEmail: string } | null} github
 * @param {Record<string, string | undefined>} env @param {typeof readGitFacts} [readFacts]
 * @param {string} [after] what the refusal says was done (midway through a split, the split says it) */
export function assertCommitIdentity(
  cwd,
  github,
  env,
  readFacts = readGitFacts,
  after = "Nothing was posted or committed.",
) {
  const r = checkCommitIdentity({
    command: "git commit --cleanup=whitespace -m issuekit",
    env,
    factsAt: (d) => (d === "" ? readFacts(cwd) : { why: `no git facts for ${d}` }),
    github,
  });
  if (r.decision === "deny")
    throw new Error(
      `${r.reason}\n  The repo is ${cwd}: \`git -C ${JSON.stringify(cwd)} config user.email ${github?.commitEmail ?? ""}\`.${after ? ` ${after}` : ""}`,
    );
}

/** Say where the commit landed when it is not the process cwd (a one-child workspace parent).
 * @param {string} cwd */
const noteFolder = (cwd) => {
  if (cwd !== process.cwd()) console.log(`  in ${cwd} (the only repo of this workspace)`);
};

/**
 * Does git run a pre-commit hook of the project's own in `cwd`? Then the change is ONE commit: such
 * a hook judges the change as a whole (docs with their code), and a commit of one kind can never
 * satisfy it. `rev-parse --git-path` is git's own lookup (core.hooksPath, a linked worktree's
 * common dir); a relative answer is read from the top level, where git runs hooks; a file git
 * cannot execute is no hook. husky 9 puts a wrapper for every hook in `<dir>/_`, which runs
 * `<dir>/pre-commit` when there is one: only that file counts.
 * @param {string} cwd @returns {boolean}
 */
function hasPreCommitHook(cwd) {
  const top = git(["rev-parse", "--show-toplevel"], cwd);
  const hook = path.resolve(top, git(["rev-parse", "--git-path", "hooks/pre-commit"], top));
  if (!hookRunnable(hook)) return false;
  const dir = path.dirname(hook);
  return path.basename(dir) !== "_" || existsSync(path.join(dir, "..", "pre-commit"));
}

/**
 * Stage `paths` as they are in `tree` (a tree id), or as in HEAD when `tree` is empty (unstaging
 * them). `git reset [<tree-ish>] --pathspec-from-file` touches only the index, so a change left
 * unstaged in the working tree stays unstaged; a path absent from the tree leaves the index (a
 * staged deletion). Literal pathspecs: a `*` in a file name is not a glob. `paths` are
 * repo-relative (`git diff --cached --name-only`), so git runs at the top level `top`, never in
 * the caller's subfolder.
 * @param {string[]} paths @param {string} tree @param {string} top
 */
function stageFrom(paths, tree, top) {
  if (!paths.length) return;
  const args = ["-C", top, "--literal-pathspecs", "reset", "-q", ...(tree ? [tree] : [])];
  run("git", [...args, "--pathspec-from-file=-", "--pathspec-file-nul"], {
    input: paths.join("\0"),
  });
}

/**
 * Commit the index of `cwd` with `message`; returns the short sha. Throws when git fails or no new
 * commit whose subject cites `num` in `form` (issueRefsIn, the readers' own) landed (a pre-commit
 * hook can fail after the gate said yes).
 * @param {string} message @param {string} num @param {IssueRefForm} form @param {string} cwd
 * @returns {string}
 */
function commitOnce(message, num, form, cwd) {
  const before = git(["rev-parse", "HEAD"], cwd);
  const r = run("git", commitArgs(message), { allowFail: true, cwd });
  if (r.status !== 0) throw new Error(`git commit failed:\n${r.err || r.out}`);
  const subject = git(["log", "-1", "--pretty=%s"], cwd);
  if (git(["rev-parse", "HEAD"], cwd) === before || !citesIssue(subject, num, form))
    throw new Error(`commit did not land as expected (HEAD is "${subject}")`);
  return git(["rev-parse", "--short", "HEAD"], cwd);
}

/**
 * Make the commits of `steps` in order (#138). Before the first, every later kind is unstaged; each
 * later kind is staged again from `tree` (the full staged change) just before its commit. Before
 * each commit `checkIdentity` runs again: a hook of the commit before may have changed git's
 * identity. A failure stages every kind left again, keeps the commits made, and throws naming both.
 * @param {import("./issuekit-commit.split.js").Step[]} steps @param {string} num
 * @param {IssueRefForm} form @param {string} cwd the commit folder @param {() => void} checkIdentity
 */
function commitSteps(steps, num, form, cwd, checkIdentity) {
  const tree = steps.length > 1 ? run("git", ["write-tree"], { cwd }).out : "";
  const top = git(["rev-parse", "--show-toplevel"], cwd);
  /** @type {string[]} */
  const done = [];
  for (const [i, step] of steps.entries()) {
    try {
      checkIdentity();
      if (tree)
        stageFrom(
          i === 0 ? steps.slice(1).flatMap((s) => s.paths) : step.paths,
          i ? tree : "",
          top,
        );
      const sha = commitOnce(step.message, num, form, cwd);
      done.push(`${step.kind} ${sha}`);
      console.log(`committed ${sha} — ${step.message.split("\n")[0] ?? ""}`);
    } catch (e) {
      const left = steps.slice(i);
      if (tree)
        stageFrom(
          left.flatMap((s) => s.paths),
          tree,
          top,
        );
      const subject =
        (left.length === 1 ? left[0]?.message : steps[0]?.message)?.split("\n")[0] ?? "";
      throw new Error(
        `${/** @type {Error} */ (e).message}\n` +
          `  committed: ${done.join(", ") || "none"}\n` +
          `  left: ${left.map((s) => s.kind).join(", ")} — staged again; fix the cause, then finish with\n` +
          `  issuekit commit ${num} -m ${JSON.stringify(subject)}\n` +
          "  Labels NOT changed.",
        { cause: e },
      );
    }
  }
}

/** The deploy-gate labels the commit stage sets, and the one it removes. */
const ADD_LABELS = ["committed", "fixed-pending-deploy"];
const REMOVE_LABELS = ["needs-deploy"];
/**
 * Set the deploy-gate labels on issue `num` in `repo`, only those the repo has (#142): gh refuses
 * the whole edit when one named label is missing. The repo's labels are read once (`listLabels`, the one
 * reader); when they cannot be read the edit names all three, as before. When the repo has neither add-label there
 * is no edit. Returns the line to print: what was set, what the repo lacks.
 * @param {string} repo @param {string} num @param {string} name the issue as messages name it
 * @param {typeof gh} ghFn @returns {string}
 */
export function stampLabels(repo, num, name, ghFn) {
  const have = listLabels(repo, ghFn).labels;
  const has = (/** @type {string} */ l) => !have || have.has(l);
  const add = ADD_LABELS.filter(has);
  const remove = REMOVE_LABELS.filter(has);
  const missing = [...ADD_LABELS, ...REMOVE_LABELS].filter((l) => !has(l));
  if (add.length) {
    const flags = [...add.flatMap((l) => ["--add-label", l]), ...remove.flatMap((l) => ["--remove-label", l])]; // prettier-ignore
    const r = ghFn(["issue", "edit", String(num), "-R", repo, ...flags], { allowFail: true });
    if (r.status !== 0)
      return (
        `  ${name}: LABELS NOT SET (${r.err || "gh failed"}) — the deploy workflow closes on\n` +
        "  fixed-pending-deploy, so set it by hand or this fix stays open after it ships."
      );
  }
  const set = add.length ? add.join(" + ") : "no label set";
  const lacks = missing.length ? ` (${repo} has no ${missing.join(", ")} label)` : "";
  const deploy = missing.includes("fixed-pending-deploy")
    ? " — without fixed-pending-deploy the deploy workflow does not close this issue; close it by hand once it ships"
    : "";
  return `  ${name}: ${set}${lacks}${deploy}`;
}

/**
 * What is committed in `cwd`: the staged paths and the base repo update of issue `num` in progress
 * (#236; null when none). The update is committed whole, as ONE commit with two parents, even when
 * it changes no file; any other merge in progress is refused (updateToCommit). Else nothing staged
 * is refused.
 * @param {string} cwd @param {string} num
 * @returns {{ files: string[], update: ReturnType<typeof updateToCommit> }} */
function stagedChange(cwd, num) {
  const update = updateToCommit(cwd, num);
  // --no-renames: a rename is its deletion plus its addition, so each side sorts on its own path.
  const files = git(["diff", "--cached", "--name-only", "--no-renames", "-z"], cwd)
    .split("\0")
    .filter(Boolean);
  if (!files.length && !update)
    throw new Error("nothing staged — stage the fix first (the commit stage records what QA saw)");
  return { files, update };
}

/**
 * `issuekit commit <#N> -m "<message>"` — commit the staged fix for an issue, split into up to
 * three commits (code, tests, docs/chore; #138; one in a repo with its own pre-commit hook,
 * hasPreCommitHook), then reconcile its deploy-gate labels once. Never
 * pushes: in a project session the main session publishes with the publish tool (mcp__ui__publish);
 * in a plain terminal session `senior-analyst` + `push-method` pushes (gated by the branch model and
 * policy.push).
 * Seams of the tests: `deps.folderRepo` (the commit folder's repo; default gh in cwd),
 * `deps.askGate` (default the commit-gate script), `deps.gh` (labels and override record),
 * `deps.env` (the environment git commits with; default the process's), `deps.turn` (the clock,
 * sleep and pid check of the wait for the repo's turn, repo-turn.js).
 * The issue is read and labelled in the ISSUES repo; the folder must be the CODE repo (#140). At the
 * parent of a one-child workspace the commit folder is that child (`codeFolder`), and it is printed.
 * @param {string} num @param {Flags} flags
 * @param {{ folderRepo?: (cwd: string) => { repo: string, err: string }, askGate?: typeof askGate, gh?: typeof gh, env?: Record<string, string | undefined>,
 *   turn?: import("./repo-turn.js").TurnDeps<(ms: number) => void> }} [deps]
 */
export function cmdCommit(num, flags, deps = {}) {
  const { folderRepo: lookup = folderRepo, askGate: ask = askGate, gh: ghFn = gh } = deps;
  const env = deps.env ?? process.env;
  const cwd = codeFolder(process.cwd());
  maybeSwitchUser(flags, { cwd });
  const { code, issues: repo, form } = verbRepos(flags, cwd);
  // Before anything is asked, posted, labelled or committed: the gate and the labels must agree on the repo.
  assertSameRepo(code, lookup(cwd), repo);
  if (!/^\d+$/.test(num))
    throw new Error('commit needs an issue number: `issuekit commit 42 -m "…"`');

  const message = str(flags.m) ?? str(flags.message);
  if (!message) throw new Error('commit needs a message: `issuekit commit 42 -m "fix: … (#42)"`');
  // The reference is the pipeline's thread between a commit and its issue — and it is what the gate
  // and the label reconciliation both key on. Add it rather than failing on a message that forgot.
  //
  // But a subject citing a DIFFERENT issue splits the stage in two: the gate would judge the issue
  // in the message while the labels — and any override record — landed on the one in the argument.
  // The evidence has to sit on the issue whose gate was actually judged, so a mismatch is refused
  // before anything is asked, posted or committed.
  // A repo key resolved for this run (#265) is cited `(x#N)`; a bare number `(#N)`, as before.
  const key = issueKeyOf(num);
  const full = commitMessage(message, key, form, repo);
  const github = projectGithub(cwd, findConfig(cwd));
  assertCommitIdentity(cwd, github, env);
  const { files, update } = stagedChange(cwd, num);

  // The owner's "How far: no commit" (#151) refuses before the gate is asked; the gate reads it too.
  const stop = howFarCommitRefusal(repo, num, ghFn);
  if (stop) throw new Error(`the issue's How far line refuses this commit:\n  ${stop}`);
  // Asked ONCE, against the full staged change, before the first commit.
  const { decision, reason } = ask(`git commit -m ${JSON.stringify(full)}`, key, cwd);
  // A DENY is final: no flag overrides a blocking verdict.
  if (decision === "deny") throw new Error(`the commit gate refused this commit:\n  ${reason}`);
  if (decision !== "allow") recordOverrideOrRefuse(repo, num, flags, decision, reason, ghFn);

  // Labels only after every commit landed: labels claiming a fix is committed when it is not are
  // worse than no labels.
  // The update's commit carries the mark that says which commits are the base repo's (#236).
  const whole = update ? withBaseMark(full, update.base) : hasPreCommitHook(cwd) ? full : "";
  const steps = whole ? [{ kind: /** @type {const} */ ("all"), paths: files, message: whole }] : commitPlan(files, full, key, form); // prettier-ignore
  // The repo's turn (#271): another commit or publish in this repo, from any of its worktrees,
  // goes first; after COMMIT_WAIT_MS this one is refused naming it.
  withTurnSync(
    cwd,
    { issue: key, what: "commit" },
    () => {
      commitSteps(steps, key, form, cwd, () => {
        assertCommitIdentity(cwd, github, env, readGitFacts, "");
      });
      if (update) updateCommitted(cwd, update);
    },
    deps.turn,
  );

  // Bookkeeping, in the same call as the act it records. This used to be a separate model step, and
  // skipping it left merged fixes open forever (the deploy workflow closes on `fixed-pending-deploy`).
  const labelled = stampLabels(repo, num, issueName(key, form), ghFn);
  noteFolder(cwd);
  console.log(labelled);
  console.log(
    "  not pushed — in a project session the publish tool (mcp__ui__publish) publishes; in a plain terminal, senior-analyst + push-method.",
  );
}
