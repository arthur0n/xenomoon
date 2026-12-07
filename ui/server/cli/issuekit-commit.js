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
import { run, gh, git, resolveRepo, folderRepo, maybeSwitchUser, str } from "./issuekit-lib.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */

/** Path of a script in plugin/hooks, built from this file's own location. @param {string} name */
const hookScript = (name) =>
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "..",
    "plugin",
    "hooks",
    name,
  );

const GATE = hookScript("commit-gate.sh");
const FINGERPRINT = hookScript("tree-fingerprint.sh");
/** The longest override reason, in characters, on one line. */
export const REASON_MAX = 300;

/**
 * The message as committed: the issue reference `(#num)` counts only in the subject (the first
 * line). A subject without it gets ` (#num)` at its end; the body is kept as it is.
 * @param {string} message @param {string} num @returns {string}
 */
export function withSubjectIssue(message, num) {
  const nl = message.indexOf("\n");
  const subject = nl === -1 ? message : message.slice(0, nl);
  if (subject.includes(`(#${num})`)) return message;
  const rest = nl === -1 ? "" : message.slice(nl);
  // A CR of a CRLF line end and trailing spaces stay out of the way of the reference.
  return `${subject.replace(/\s+$/, "")} (#${num})${rest}`;
}

/**
 * The message `cmdCommit` commits, or a refusal. The subject is the first non-blank line: leading
 * blank lines go, because git's cleanup would strip them and make a later line the subject
 * (git-commit(1) `--cleanup`: "strip"/"whitespace" strip leading empty lines). A subject starting
 * with `#` is refused: under `commit.cleanup=strip` (git-config(1) `commit.cleanup`) git drops it
 * as commentary, and the `(#N)` with it. Only the subject counts: a different `(#M)` there is
 * refused; one in the body is kept.
 * @param {string} message @param {string} num @returns {string}
 */
export function commitMessage(message, num) {
  const trimmed = message.replace(/^(?:[ \t]*\r?\n)+/, "");
  const subject = trimmed.split("\n")[0] ?? "";
  if (!subject.trim()) throw new Error("commit needs a message with a subject line");
  if (subject.startsWith("#"))
    throw new Error(
      `the subject starts with "#" ("${subject}"); git can drop such a line as a comment, and ` +
        "the (#N) with it. Start the subject with text.",
    );
  const wrong = [...subject.matchAll(/\(#(\d+)\)/g)].map((m) => m[1]).filter((c) => c !== num);
  if (wrong.length)
    throw new Error(
      `the subject cites (#${wrong.join("), (#")}) but you asked to commit #${num}. ` +
        "The gate would judge one issue while the labels landed on another — commit the issue the " +
        "message is about, or fix the message.",
    );
  return withSubjectIssue(trimmed, num);
}

/**
 * The git argv of the commit. `--cleanup=whitespace` is explicit so a repo's `commit.cleanup`
 * cannot strip `#` lines from the message (git-config(1) `commit.cleanup`).
 * @param {string} full @returns {string[]}
 */
export const commitArgs = (full) => ["commit", "--cleanup=whitespace", "-m", full];

/**
 * The payload the gate reads: the hook's shape plus `xenomoon_issue`, the issue number given
 * directly, so the gate parses nothing from the command on this path.
 * @param {string} command @param {string} num @param {string} cwd
 * @returns {{ tool_input: { command: string }, cwd: string, xenomoon_issue: number }}
 */
export function gatePayload(command, num, cwd) {
  return { tool_input: { command }, cwd, xenomoon_issue: Number(num) };
}

/**
 * Ask the commit gate about a command, exactly as the hook would, with the issue number.
 * @param {string} command @param {string} num @returns {{ decision: string, reason: string }}
 */
function askGate(command, num) {
  if (!existsSync(GATE)) return { decision: "missing", reason: `no commit gate at ${GATE}` };
  // The hook finds the repo of the commit from the payload's cwd, as it does for a real tool call.
  const payload = JSON.stringify(gatePayload(command, num, process.cwd()));
  const r = run("bash", [GATE], { input: payload, allowFail: true });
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
 * @param {string} target the repo issuekit would label (resolveRepo)
 * @param {{ repo: string, err: string }} here the commit folder's repo (folderRepo)
 */
export function assertSameRepo(target, here) {
  const fix = `run \`issuekit commit\` from a checkout of ${target} (or drop --repo / fix .issuekit.json)`;
  if (!here.repo)
    throw new Error(
      `cannot tell the GitHub repo of this folder (${here.err}), so the commit gate could not read the issue either — refusing to commit.\n  Labels would go to ${target}: ${fix}.`,
    );
  if (here.repo.toLowerCase() !== target.toLowerCase())
    throw new Error(
      `this folder is a checkout of ${here.repo}, but the labels would go to ${target} — the gate would judge ${here.repo}'s issue, not ${target}'s. Refusing to commit.\n  ${fix}.`,
    );
}

/**
 * `issuekit commit <#N> -m "<message>"` — commit the staged fix for an issue, then reconcile its
 * deploy-gate labels. Never pushes: publishing is the push stage's (`senior-analyst` +
 * `push-method`, gated by the branch model and policy.push).
 * `deps.folderRepo`: the lookup of the commit folder's repo (a seam of the tests; default gh in cwd).
 * @param {string} num @param {Flags} flags
 * @param {{ folderRepo?: (cwd: string) => { repo: string, err: string } }} [deps]
 */
export function cmdCommit(num, flags, { folderRepo: lookup = folderRepo } = {}) {
  maybeSwitchUser(flags);
  const repo = resolveRepo(flags);
  // Before anything is asked, posted, labelled or committed: the gate and the labels must agree on the repo.
  assertSameRepo(repo, lookup(process.cwd()));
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
  const full = commitMessage(message, num);

  if (!git(["diff", "--cached", "--name-only"]))
    throw new Error("nothing staged — stage the fix first (the commit stage records what QA saw)");

  const { decision, reason } = askGate(`git commit -m ${JSON.stringify(full)}`, num);
  // A DENY is final: no flag overrides a blocking verdict.
  if (decision === "deny") throw new Error(`the commit gate refused this commit:\n  ${reason}`);
  if (decision !== "allow") recordOverrideOrRefuse(repo, num, flags, decision, reason);

  const r = run("git", commitArgs(full), { allowFail: true });
  if (r.status !== 0) throw new Error(`git commit failed:\n${r.err || r.out}`);

  // Confirm the commit actually landed before touching labels: a pre-commit hook can fail after the
  // gate said yes, and labels claiming a fix is committed when it is not are worse than no labels.
  const subject = git(["log", "-1", "--pretty=%s"]);
  if (!subject.includes(`(#${num})`))
    throw new Error(`commit did not land as expected (HEAD is "${subject}") — labels NOT changed`);
  const sha = git(["rev-parse", "--short", "HEAD"]);

  // Bookkeeping, in the same call as the act it records. This used to be a separate model step, and
  // skipping it left merged fixes open forever (the deploy workflow closes on `fixed-pending-deploy`).
  const labelled = gh(
    [
      "issue",
      "edit",
      String(num),
      "-R",
      repo,
      "--add-label",
      "committed",
      "--add-label",
      "fixed-pending-deploy",
      "--remove-label",
      "needs-deploy",
    ],
    { allowFail: true },
  );
  console.log(`committed ${sha} — ${full}`);
  if (labelled.status === 0) console.log(`  #${num}: committed + fixed-pending-deploy`);
  else
    console.log(
      `  #${num}: LABELS NOT SET (${labelled.err || "gh failed"}) — the deploy workflow closes on\n` +
        "  fixed-pending-deploy, so set it by hand or this fix stays open after it ships.",
    );
  console.log("  not pushed — publishing is the push stage's.");
}
