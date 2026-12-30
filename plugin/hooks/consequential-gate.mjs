#!/usr/bin/env node
/* global process */
// PreToolUse(Bash; and Edit/Write/MultiEdit/NotebookEdit for the state-file refusal) — the consequential-action gate for the callers the PERMISSION LAYER cannot see.
//
// `canUseTool` (ui-control.js → consequentialActionGate) gates push / dependency mutation / branch
// creation, and it is the right place for that judgement. But it only exists inside sessions the
// framework's own server spawns. Two whole surfaces are outside it:
//
//   1. a terminal `claude` session, which loads this plugin and never loads canUseTool at all; and
//   2. SUB-AGENTS — `block-main-loop-mutations.sh` exits the moment it sees an `agent_id`, on
//      purpose ("this gate is about the orchestrator's ROLE, not about risk").
//
// So a sub-agent pushing from a terminal met no gate whatsoever. Two live projects had each written
// their own branch-creation hook to cover precisely this, which is the evidence that the gap is
// real and that a hook is the layer that closes it.
//
// IDENTITY BOUNDARY: the payload names no agent — only whether an `agent_id` is present. So this
// surface enforces role COARSELY (sub-agent vs main) plus per-project policy; who may type a push
// (in a project session the main session publishes with mcp__ui__publish instead; in a plain
// terminal senior-analyst + push-method pushes) is enforced by the SERVER's permission layer,
// the surface where the pipeline and autonomous runs actually execute. A sub-agent push here is a
// policy-governed question (or allow), never a silent pass and never an unappealable deny.
//
// It does NOT try to detect whether the layer is also present. Two coordination schemes were tried
// and both failed in the same direction — an inherited env marker silenced this hook in nested
// sessions the layer never mediates, and deferring the layer on this file's existence silenced the
// LAYER whenever this hook did not actually run. So both judge what they can see, and a command
// can draw two prompts in a server session. That is the accepted cost: a duplicate question is a
// nuisance, a silent allow is the failure both layers exist to prevent.
//
// Matchers are IMPORTED, never restated: ui/lib/consequential.js is the single definition both
// layers read. Policy is the SESSION's project's (#84): project-policy.mjs resolves the project
// from the payload's `cwd` and reads `<project>/.xenomoon/settings.json` through
// ui/lib/project-settings.js — never the install's `.xenomoon.json`, which one install shares
// between several projects.
//
// Fail-OPEN on its own errors. A guard that wedges every Bash call on its own bug is a worse
// failure than the one it prevents, and this matches block-destructive-git.sh and both projects'
// guards. ONE exception, fail-CLOSED: the framework-code check (#299, `frameworkCodeGate`). When it
// cannot load or decide, an edit or a command is refused in a session that may be a project's.
import { existsSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The project-policy helper beside this file, loaded so that a missing or broken copy cannot kill
 * the gate. A STATIC import of it aborted this module before stdin was read: no decision was
 * printed and the command ran unasked. Shape-checked like consequential.js below; when unusable,
 * `why` names the cause and the gate judges on shape alone (the blind path needs no framework root).
 * @returns {Promise<{ helper: typeof import("./project-policy.mjs") | null, why: string }>} */
async function loadPolicyHelper() {
  try {
    const h = await import("./project-policy.mjs");
    const missing = [
      ["FRAMEWORK_DIR", typeof h.FRAMEWORK_DIR === "string" && h.FRAMEWORK_DIR.length > 0],
      ["projectPolicy", typeof h.projectPolicy === "function"],
    ]
      .filter(([, ok]) => !ok)
      .map(([name]) => name);
    if (missing.length)
      return {
        helper: null,
        why: `plugin/hooks/project-policy.mjs loaded but is missing: ${missing.join(", ")} (version-skewed install)`,
      };
    return { helper: h, why: "" };
  } catch {
    return {
      helper: null,
      why: "plugin/hooks/project-policy.mjs could not be loaded (the file is absent, or it failed at load)",
    };
  }
}

/** The approval keys this gate reads. Each must be exactly "allow" or "ask". */
const MODE_KEYS = ["push", "merge", "dependencies", "branchCreate", "spend", "migrationPush"];
/** Every action asks — the gate's OWN fallback, because it is needed precisely when the helper
 * (which holds the canonical one) is unusable or answered nonsense. */
const ALL_ASK = Object.freeze({
  ...Object.fromEntries(MODE_KEYS.map((k) => [k, "ask"])),
  spendPatterns: /** @type {string[]} */ ([]),
  migrationsPending: "",
});
/** @typedef {{ policy: Record<string, unknown> & { spendPatterns: string[], migrationsPending: string }, projectDir: string, why: string }} PolicyResult */

const INVALID_RESULT =
  "plugin/hooks/project-policy.mjs returned an invalid result (or failed) for this session";

/** The ONE place the helper's answer is checked. Anything but the exact shape — null, a
 * non-object, a policy missing or not an object, a mode other than "allow"/"ask", non-string
 * patterns, a non-string checker or directory — is replaced whole by all-ask with no project: a
 * missing mode must ask, never skip its question.
 * @param {unknown} r @returns {PolicyResult} */
function checkedPolicy(r) {
  const res = /** @type {{ policy?: unknown, projectDir?: unknown, why?: unknown } | null} */ (r);
  const p = /** @type {Record<string, unknown> | null} */ (
    res && typeof res === "object" && res.policy && typeof res.policy === "object"
      ? res.policy
      : null
  );
  const ok =
    p !== null &&
    typeof res?.projectDir === "string" &&
    MODE_KEYS.every((k) => p[k] === "allow" || p[k] === "ask") &&
    Array.isArray(p.spendPatterns) &&
    p.spendPatterns.every((s) => typeof s === "string") &&
    typeof p.migrationsPending === "string";
  if (!ok || !res) return { policy: ALL_ASK, projectDir: "", why: INVALID_RESULT };
  return {
    policy: /** @type {PolicyResult["policy"]} */ (p),
    projectDir: /** @type {string} */ (res.projectDir),
    why: typeof res.why === "string" ? res.why : "",
  };
}

/** The helper's answer for this cwd, never a throw or a rejection. Without a helper: all-ask, and
 * the helper's own failure is the reason.
 * @param {{ projectPolicy: (cwd: unknown) => unknown } | null} helper @param {string} cwd
 * @param {string} helperWhy @returns {Promise<PolicyResult>} */
async function sessionPolicy(helper, cwd, helperWhy) {
  if (!helper) return { policy: ALL_ASK, projectDir: "", why: helperWhy };
  try {
    return checkedPolicy(await helper.projectPolicy(cwd));
  } catch {
    return { policy: ALL_ASK, projectDir: "", why: INVALID_RESULT };
  }
}

/** ui/lib/consequential.js exports this gate decides with. The command itself is read ONCE, by
 * `commandFactsAt` (framework-remote.js → consequential.read.js `readCommand`, #138): this file
 * holds no matcher of its own and never tests the command text while the rules are loaded. */
const MATCHER_EXPORTS = /** @type {const} */ ([
  ["pushDecision", (/** @type {any} */ x) => typeof x === "function"],
  ["mergeDecision", (/** @type {any} */ x) => typeof x === "function"],
  ["FRAMEWORK_MERGE_DENY", (/** @type {any} */ x) => typeof x === "string" && x.length > 0],
  ["WORKTREE_ADD_DENY", (/** @type {any} */ x) => typeof x === "string" && x.length > 0],
  ["rawIssueWriteDeny", (/** @type {any} */ x) => typeof x === "function"],
]);

/** The framework root: the helper's recorded one, or the in-place layout (`<plugin>/hooks/../..`)
 * when the helper is unusable. @param {{ FRAMEWORK_DIR: string } | null} helper */
const frameworkRoot = (helper) =>
  helper
    ? helper.FRAMEWORK_DIR
    : path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The raw-issue-write classifier for the BLIND path, loaded ON ITS OWN (ui/lib/consequential.issue.js
 * and the reader shell-read.js, its one sibling, which loads only its own sibling shell-read.scan.js), so a failure of the other
 * matchers does not lose it. Null when either cannot be loaded or lacks an export.
 * @param {string} root
 * @returns {Promise<{ issueWriteIn: (segs: string[][]) => string | null, lexSegments: (cmd: string) => string[][], rawIssueWriteDeny: (form: string, ik: string) => string } | null>} */
async function loadIssueClassifier(root) {
  try {
    const c = await import(path.join(root, "ui", "lib", "consequential.issue.js"));
    const r = await import(path.join(root, "ui", "lib", "shell-read.js"));
    const ok =
      typeof c.issueWriteIn === "function" &&
      typeof c.rawIssueWriteDeny === "function" &&
      typeof r.lexSegments === "function";
    return ok
      ? { issueWriteIn: c.issueWriteIn, lexSegments: r.lexSegments, rawIssueWriteDeny: c.rawIssueWriteDeny } // prettier-ignore
      : null;
  } catch {
    return null;
  }
}

/** The refusal of a command nested past the shell reader's depth budget (#128), or null for any
 * other error: the reader (ui/lib/shell-read.js) throws `ShellTooDeep` for it, and an unreadable
 * command is refused, never judged on all-false facts. Matched by name: the reader is loaded by
 * path. @param {unknown} e @returns {string | null} */
const tooDeepDeny = (e) =>
  e instanceof Error && e.name === "ShellTooDeep"
    ? `This command is nested too deep to read (${e.message}), so it is refused. Write it with fewer substitutions or quotes nested one inside another.`
    : null;

/** Deliberately crude and fail-closed, and it runs ONLY when the framework install is broken (the
 * classifier itself cannot be loaded): `gh` as a word bounded on both sides by anything that is not
 * a letter, digit, `_` or `-` (so a redirection, a quote, a parenthesis, a slash of a full path all
 * count), and `issue` or `api` anywhere in the text. Not a second copy of the rule: it refuses
 * reads and some harmless commands too, on purpose. */
const BLIND_GH_RE = /(?:^|[^A-Za-z0-9_-])gh(?![A-Za-z0-9_-])/;
const BLIND_ISSUE_OR_API_RE = /issue|api/;

/** The raw-issue-write denial for this command: the classifier's, or — when it could not be
 * loaded — a refusal of every `gh` command naming `issue` or `api`.
 * @param {string} cmd @param {Awaited<ReturnType<typeof loadIssueClassifier>>} cls
 * @param {string} root @returns {string[]} */
function issueDenials(cmd, cls, root) {
  if (cls) {
    let form;
    try {
      form = cls.issueWriteIn(cls.lexSegments(cmd));
    } catch (e) {
      const deep = tooDeepDeny(e);
      if (deep) return [deep];
      throw e;
    }
    return form
      ? [cls.rawIssueWriteDeny(form, path.join(root, "ui", "server", "cli", "issuekit.js"))]
      : [];
  }
  if (!BLIND_GH_RE.test(cmd) || !BLIND_ISSUE_OR_API_RE.test(cmd)) return [];
  return [
    "The raw issue-write check could not be loaded (ui/lib/consequential.issue.js is absent, " +
      "failed at load, or lacks issueWriteIn/rawIssueWriteDeny, or shell-read.js is unusable), so every `gh` command that " +
      "names `issue` or `api` is refused, reads included. Reinstall the framework. To write on an " +
      "issue meanwhile, use issuekit (`issuekit record|attempt|new|patch|close|resolve`).",
  ];
}

/** ui/lib/framework-remote.js exports this gate calls; shape-checked like MATCHER_EXPORTS. */
const REMOTE_EXPORTS = /** @type {const} */ ([
  ["commandFactsAt", (/** @type {any} */ x) => typeof x === "function"],
]);

/** The real matchers, LOADED and the right shape. An import that merely succeeds is not enough: a
 * stale install can hold a consequential.js that predates one of these exports, and calling it
 * would throw mid-decision. The root is the helper's recorded one; only when the helper is
 * unusable is the in-place layout (`<plugin>/hooks/../..`) tried, as a last attempt, so a broken
 * helper does not throw the real classifiers away. A copied plugin fails that import (or the
 * shape check) and goes blind, exactly as before.
 * @param {{ FRAMEWORK_DIR: string } | null} helper @param {string} helperWhy
 * @returns {Promise<{ m: any, root: string, why: string }>} */
async function loadMatchers(helper, helperWhy) {
  const root = frameworkRoot(helper);
  let mod;
  try {
    mod = await import(path.join(root, "ui", "lib", "consequential.js"));
  } catch {
    // The path is deliberately RELATIVE: this string lands in approval prompts that get pasted
    // into issues, and an absolute one carries the operator's username for no diagnostic gain.
    return {
      m: null,
      root,
      why:
        helperWhy ||
        "ui/lib/consequential.js could not be loaded at all (wrong framework root, or the file is absent)",
    };
  }
  const missing = MATCHER_EXPORTS.filter(([name, ok]) => !ok(mod[name])).map(([name]) => name);
  if (missing.length) {
    const skew = `ui/lib/consequential.js loaded but is missing: ${missing.join(", ")} (version-skewed install)`;
    return { m: null, root, why: helperWhy ? `${helperWhy}; ${skew}` : skew };
  }
  let fr;
  try {
    fr = await import(path.join(root, "ui", "lib", "framework-remote.js"));
  } catch {
    const gone =
      "ui/lib/framework-remote.js could not be loaded (the file is absent, or it failed at load)";
    return { m: null, root, why: helperWhy ? `${helperWhy}; ${gone}` : gone };
  }
  const frMissing = REMOTE_EXPORTS.filter(([name, ok]) => !ok(fr[name])).map(([name]) => name);
  if (frMissing.length) {
    const skew = `ui/lib/framework-remote.js loaded but is missing: ${frMissing.join(", ")} (version-skewed install)`;
    return { m: null, root, why: helperWhy ? `${helperWhy}; ${skew}` : skew };
  }
  const frameworkRepo = typeof fr.frameworkRepo === "function" ? fr.frameworkRepo : null;
  return { m: { ...mod, commandFactsAt: fr.commandFactsAt, frameworkRepo }, root, why: helperWhy };
}

/** In a project-server session (`XENOMOON_PROJECT_SESSION=1`, set by session-env.js
 * `buildSessionEnv`) a project PR merge typed by hand is refused whatever policy.merge says
 * (#159): the server layer's own refusal (ui-control.js `handMerge`) never runs when this hook
 * stays silent. Same check (`handMergeIn`) and text. False outside such a session, and
 * when anything it needs is unusable (fail-OPEN, as the header says).
 * @param {any} m @param {string} cmd @param {string} dir the session's folder ("" unknown)
 * @param {string} root @param {(dir: string) => string | null} readRepo @returns {Promise<boolean>} */
async function handMergeInSession(m, cmd, dir, root, readRepo) {
  if (process.env.XENOMOON_PROJECT_SESSION !== "1") return false;
  if (typeof m.handMergeIn !== "function" || typeof m.HAND_MERGE_DENY !== "string") return false;
  const real = (/** @type {string} */ p) => {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  };
  try {
    return m.handMergeIn(cmd, dir, root, readRepo, real) === true;
  } catch {
    return false;
  }
}

// Last-resort tripwires for when the real matchers cannot be loaded. Deliberately CRUDE and
// deliberately not classifiers: their only job is to notice that something consequential-SHAPED
// went past while this gate was blind. They are kept SEPARATE by shape so the degraded path can
// still tell a push from a branch. Push blind-asks rather than blind-denies now: the role rule is
// WHICH lane pushes (in a plain terminal senior-analyst + push-method), and this surface cannot
// see a lane at all — a blind deny would block that push on exactly the degraded installs where a
// human is watching anyway. The deps deny stays a deny: it names no lane, it is the same for every worker.
const BLIND_PUSH_RE = /\bgit\s+([^&|;]*\s)?push\b/;
const BLIND_MERGE_RE = /\bgh\s+pr\s+merge\b|\bissuekit(\.js)?\s+(pr\s+merge\b|promote\b)/;
const BLIND_DEPS_RE =
  /\b(npm|pnpm|yarn|bun)\s+([^&|;]*\s)?(add|install|i|remove|uninstall|rm|update|upgrade|up|dedupe)\b/;
// A worktree add has to stay refused on the degraded path too: `worktree` followed anywhere by
// `add`, shape only and conservative (quoted text and other verbs that happen to follow count too).
const BLIND_WORKTREE_ADD_RE = /\bworktree\b[\s\S]*\badd\b/;
const BLIND_WORKTREE_ADD_DENY =
  "Worktrees are never made by hand: use `issuekit worktree <N>` (or `issuekit worktree <N> --branch <name>`; for Proof, `issuekit worktree <N> --at <sha>`). " +
  "The consequential-action gate is judging on shape alone, so every command naming `worktree` and then `add` is refused. Reinstall the framework.";
const BLIND_BRANCH_RE = /\bgit\s+(-C\s+\S+\s+)?(branch|worktree)\b|\bgit\s+(checkout|switch)\s+-/;
// Money has to survive the degraded path too. The project's declared patterns are unreachable here
// (they live in a config this branch may not have read), but the well-known metered hosts are a
// constant — and a blind gate that keeps the push rule while dropping the spend rule protects
// history and lets the balance go.
const BLIND_SPEND_RE =
  /\b(api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.groq\.com|api\.mistral\.ai|api\.cohere\.ai|openrouter\.ai|api\.replicate\.com|api\.elevenlabs\.io)\b/i;

/** @param {"ask" | "deny"} decision @param {string} reason */
function emit(decision, reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: decision,
        permissionDecisionReason: reason,
      },
    }),
  );
  process.exit(0);
}
/** @param {string} reason */
const ask = (reason) => emit("ask", reason);
/** A rule about ROLE, not a question for a human — so it must never arrive as an approvable
 * prompt. @param {string} reason */
const deny = (reason) => emit("deny", reason);

/** ONE decision for one command, whatever it does. Both paths through this hook — rules loaded and
 * rules unreachable — funnel through here, because the bug this exists to prevent was structural:
 * deciding on the first match let a human approve a prompt about one consequence while a second
 * one rode along unnamed. Denials win outright; nothing runs, so the questions are moot.
 * Returns only when there was nothing to say.
 * `note`, when given, is appended to the question (never counted as one).
 * @param {string[]} denials @param {string[]} questions @param {string} [note] */
function decide(denials, questions, note = "") {
  if (denials.length) deny(denials.join("\n\n"));
  const tail = note ? `\n\n${note}` : "";
  if (questions.length === 1) ask((questions[0] ?? "") + tail);
  if (questions.length > 1)
    ask(
      `This ONE command does ${questions.length} consequential things — approving it approves all of them:\n\n` +
        questions.map((q) => `• ${q}`).join("\n\n") +
        tail,
    );
}

/** Judging on shape alone: the real matchers could not be loaded. The raw-issue-write verdict is
 * NOT shape-judged here: it comes in from the classifier loaded on its own (`issueDenied`).
 * Returns only when silent.
 * @param {string} cmd @param {boolean} isSubagent @param {string} why @param {string[]} issueDenied */
function blindDecide(cmd, isSubagent, why, issueDenied) {
  const blind = `The consequential-action gate is judging on shape alone: ${why}. Reinstall the framework.`;
  /** @type {string[]} */ const blindDenials = [...issueDenied];
  /** @type {string[]} */ const blindQuestions = [];
  const pushShaped = BLIND_PUSH_RE.test(cmd);
  const depsShaped = BLIND_DEPS_RE.test(cmd);
  const mergeShaped = BLIND_MERGE_RE.test(cmd);

  if (BLIND_WORKTREE_ADD_RE.test(cmd)) blindDenials.push(BLIND_WORKTREE_ADD_DENY);
  if (isSubagent && depsShaped)
    blindDenials.push(
      `Agents never add, remove or re-pin packages. ${blind} A dependency-shaped command from a worker is refused.`,
    );
  if (isSubagent && mergeShaped)
    blindDenials.push(
      `Merging and promoting are the orchestrator's plumbing, never a worker's. ${blind} A merge-shaped command from a worker is refused.`,
    );

  if (BLIND_SPEND_RE.test(cmd))
    blindQuestions.push(
      `This calls a metered API endpoint and SPENDS real credits. ${blind} Confirm the scope before approving.`,
    );
  if (pushShaped)
    blindQuestions.push(
      `This looks like a push. In a project session the main session publishes with the publish tool (mcp__ui__publish), not a typed push; in a plain terminal session the push is \`senior-analyst\` running \`push-method\`, and every other lane reports ready-to-push instead of pushing. ${blind} Approve only if that terminal push is what is running.`,
    );
  if (!isSubagent && mergeShaped) blindQuestions.push(`This looks like a merge/promote. ${blind}`);
  if (!isSubagent && depsShaped)
    blindQuestions.push(`This looks like a dependency change. ${blind}`);
  if (BLIND_BRANCH_RE.test(cmd)) blindQuestions.push(`This looks like a branch creation. ${blind}`);

  decide(blindDenials, blindQuestions);
}

/** ui/lib/main-checkout-edit.js exports the edit branch calls; shape-checked like MATCHER_EXPORTS. */
const MAIN_CHECKOUT_EXPORTS = /** @type {const} */ ([
  ["mainCheckoutEditDeny", (/** @type {any} */ x) => typeof x === "function"],
  ["MAIN_CHECKOUT_EDIT_DENY", (/** @type {any} */ x) => typeof x === "string"],
]);

/** A sub-agent's edit of a file in the main checkout of a project built in worktrees (#125): DENY,
 * the same predicate and message as the permission layer (ui/lib/main-checkout-edit.js). Loaded on
 * its own, so a skewed copy (absent, failing at load, missing an export) loses only this rule and
 * fails OPEN like the rest of the edit branch; the state-file refusal still judges.
 * @param {string} root @param {{ toolName: string, filePath: unknown, projectDir: string, isSubagent: boolean, cwd: string, session: unknown }} call */
async function mainCheckoutGate(root, call) {
  try {
    const mc = await import(path.join(root, "ui", "lib", "main-checkout-edit.js"));
    if (!MAIN_CHECKOUT_EXPORTS.every(([name, ok]) => ok(mc[name]))) return;
    const msg = mc.mainCheckoutEditDeny(call);
    if (typeof msg === "string" && msg) deny(msg);
  } catch {
    // predicate unreachable or threw: never block (header: fail-OPEN on its own errors)
  }
}

/** An edit of a library record (#76): DENY for every agent, the same predicate and message as the
 * permission layer (ui/lib/library-paths.js). Loaded on its own, so a skewed copy loses only this
 * rule (fail-OPEN, like mainCheckoutGate).
 * @param {string} root @param {{ toolName: string, filePath: unknown, root: string, base: string }} call */
async function libraryRecordGate(root, call) {
  try {
    const lp = await import(path.join(root, "ui", "lib", "library-paths.js"));
    const msg = typeof lp.libraryRecordDeny === "function" ? lp.libraryRecordDeny(call) : null;
    if (typeof msg === "string" && msg) deny(msg);
  } catch {
    // predicate unreachable or threw: never block (header: fail-OPEN on its own errors)
  }
}

/** An edit of a file of the repo's own folder by the setup chat (#334): ASK, one card per change,
 * for helpers too and when the chat allows all edits (an ask outranks a grant). The same rule as
 * the permission layer (ui/lib/own-folder-changes.js). Loaded on its own (fail-OPEN, like
 * mainCheckoutGate). @param {string} root
 * @param {{ projectDir: string, session: unknown, filePath: unknown, base: string }} call */
async function ownFolderSetupGate(root, call) {
  try {
    const of = await import(path.join(root, "ui", "lib", "own-folder-changes.js"));
    if (typeof of.setupEditAsks === "function" && of.setupEditAsks(call) === true)
      ask(
        "Setup changes this file in the repo's own folder, with no issue. Yes writes it; No leaves it as it is.",
      );
  } catch {
    // predicate unreachable or threw: never block (header: fail-OPEN on its own errors)
  }
}

/** A direct edit of the project's tasks.json / settings.json: DENY for every agent, the same
 * edit-tool list, predicate and message as the permission layer (ui/lib/project-paths.js). A tool
 * outside EDIT_TOOLS returns before any project lookup. Relative paths resolve against the
 * session's cwd. Fail-open when the predicate cannot be loaded, like every other error. Then a
 * sub-agent's edit of the main checkout (mainCheckoutGate).
 * A read tool (READ_TOOLS) that can reach a state file no agent reads is refused the same way.
 * @param {string} toolName @param {unknown} filePath @param {string} cwd @param {boolean} isSubagent
 * @param {unknown} toolInput the whole tool input (a read tool's `path`)
 * @param {unknown} session the payload's `session_id`: the chat (#334) */
async function stateFileGate(toolName, filePath, cwd, isSubagent, toolInput, session) {
  const { helper, why } = await loadPolicyHelper();
  try {
    const pp = await import(path.join(frameworkRoot(helper), "ui", "lib", "project-paths.js"));
    const read = pp.READ_TOOLS?.has(toolName) === true;
    if (!read && !pp.EDIT_TOOLS.has(toolName)) return;
    const { projectDir } = await sessionPolicy(helper, cwd, why);
    const ws = await import(path.join(frameworkRoot(helper), "ui", "lib", "workspace.js"));
    const dir = projectDir || cwd;
    const board = ws.ownerBoardDir(dir, { lenient: true });
    if (read) {
      if (pp.protectedReadRefused(toolName, toolInput, dir, cwd || projectDir, board))
        deny(pp.PROTECTED_READ_DENY);
      return;
    }
    const name = pp.protectedStateFile(filePath, dir, cwd || projectDir, board);
    if (name) deny(pp.protectedStateDeny(name));
    await libraryRecordGate(frameworkRoot(helper), { toolName, filePath, root: dir, base: cwd || dir }); // prettier-ignore
    if (projectDir) {
      const base = cwd || projectDir;
      await ownFolderSetupGate(frameworkRoot(helper), { projectDir, session, filePath, base });
      await mainCheckoutGate(frameworkRoot(helper), { toolName, filePath, projectDir, isSubagent, cwd: base, session }); // prettier-ignore
    }
  } catch {
    // predicate unreachable or threw: never block (header: fail-OPEN on its own errors)
  }
}

/** The package gate's decision (ui/lib/package-gate.js packageDecision, #179), loaded by the
 * recorded framework root: the same rule and texts as the web gate. Only a literal "allow" passes;
 * a module that cannot load, throws or answers nonsense refuses a worker and asks the main session.
 * @param {string} root @param {string} cmd
 * @param {{ installDir: string, projectDir: string, isSubagent: boolean }} where
 * @returns {Promise<{ verdict: "allow" } | { verdict: "deny" | "ask", message: string }>} */
async function packageVerdict(root, cmd, where) {
  const broken = "The package gate could not be loaded, so this dependency change is not checked against the Design."; // prettier-ignore
  try {
    const pg = await import(path.join(root, "ui", "lib", "package-gate.js"));
    const d = pg.packageDecision(cmd, where);
    if (d?.verdict === "allow") return { verdict: "allow" };
    if ((d?.verdict === "deny" || d?.verdict === "ask") && typeof d.message === "string") return d;
  } catch {
    /* refused or asked below */
  }
  return { verdict: where.isSubagent ? "deny" : "ask", message: broken };
}

/** The refusal of a branch that would track a base (ui/lib/consequential.track.js `trackBaseDeny`,
 * #197), or null. Loaded on its own by the recorded framework root, so a skewed copy loses only
 * this rule (fail-OPEN, like mainCheckoutGate).
 * @param {string} root @param {string} cmd @param {string} dir the session's folder
 * @param {unknown} doctrine `readBranchModel`'s answer (its prod and dev are bases)
 * @returns {Promise<string | null>} */
async function trackDeny(root, cmd, dir, doctrine) {
  try {
    const t = await import(path.join(root, "ui", "lib", "consequential.track.js"));
    const d = /** @type {{ prod?: unknown, dev?: unknown } | null} */ (doctrine);
    const bases = [d?.prod, d?.dev].filter((b) => typeof b === "string");
    const msg = typeof t.trackBaseDeny === "function" ? t.trackBaseDeny(cmd, dir, bases) : null;
    return typeof msg === "string" && msg ? msg : null;
  } catch {
    return null; // check unreachable or threw: never block (header: fail-OPEN on its own errors)
  }
}

/** The refusal of a record change before the owner's Yes on the record card (ui/lib/records-gate.js
 * `recordsDeny`, #333), or null. Loaded on its own by the recorded framework root, so a skewed copy
 * loses only this rule (fail-OPEN, like trackDeny).
 * @param {string} root @param {string} cmd @param {string} cwd the session's folder
 * @param {string} projectDir the folder whose board is read
 * @returns {Promise<string | null>} */
async function recordsDeny(root, cmd, cwd, projectDir) {
  try {
    const r = await import(path.join(root, "ui", "lib", "records-gate.js"));
    const msg = typeof r.recordsDeny === "function" ? r.recordsDeny(cmd, { cwd, projectDir }) : null; // prettier-ignore
    return typeof msg === "string" && msg ? msg : null;
  } catch {
    return null; // check unreachable or threw: never block (header: fail-OPEN on its own errors)
  }
}

/** The edit tools, for the fail-closed path below only: there ui/lib/project-paths.js
 * `EDIT_TOOLS` may be unreachable too. */
const FALLBACK_EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const FRAMEWORK_CHECK_BROKEN =
  "The framework-code check could not be loaded or could not decide, so this change is refused.\n" +
  "Reinstall the framework.\n" +
  "To report a framework bug, file an issue with the File card (mcp__ui__pass with no command).";

/** May this session be a project's, judged without the shared modules and on the safe side: the
 * project server set its start folder, or the start folder or any folder above it holds
 * `.xenomoon/` or is a linked git worktree (its `.git` is a file). */
function mayBeProjectSession() {
  if (process.env.XENOMOON_PROJECT_DIR) return true;
  const start = process.env.CLAUDE_PROJECT_DIR ?? "";
  if (!start) return false;
  for (let d = path.resolve(start); ; d = path.dirname(d)) {
    if (existsSync(path.join(d, ".xenomoon")) || isGitFile(path.join(d, ".git"))) return true;
    if (path.dirname(d) === d) return false;
  }
}

/** Is `p` a file (a linked worktree's `.git`)? @param {string} p */
function isGitFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** A change to framework code from a project session (#299): DENY, with the one check and text of
 * ui/lib/framework-code.js `hookRefusal` (the owner pass reads it too). Fail-CLOSED: a check that
 * cannot load, throws or answers what is neither a text nor null refuses an edit or a command when
 * the session may be a project's. Returns only when silent.
 * @param {string} toolName @param {unknown} toolInput @param {string} cwd */
async function frameworkCodeGate(toolName, toolInput, cwd) {
  const { helper } = await loadPolicyHelper();
  const root = frameworkRoot(helper);
  /** @type {unknown} */ let msg;
  try {
    const fc = await import(path.join(root, "ui", "lib", "framework-code.js"));
    msg = fc.hookRefusal({ toolName, toolInput, cwd, env: process.env, frameworkDir: root });
  } catch {
    msg = undefined;
  }
  if (typeof msg === "string" && msg) deny(msg);
  if (msg === null) return;
  const judged = toolName === "Bash" || FALLBACK_EDIT_TOOLS.has(toolName);
  if (judged && mayBeProjectSession()) deny(FRAMEWORK_CHECK_BROKEN);
}

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  void (async () => {
    let cmd = "";
    let isSubagent = false;
    let toolName = "";
    /** @type {unknown} an edit tool's target path */
    let editPath = "";
    /** @type {unknown} the whole tool input (a read tool's `path`) */
    let toolInput;
    /** @type {unknown} the session's folder — it, not the install, names the project */
    let cwd;
    /** @type {unknown} the chat's SDK id (#334) */
    let session;
    try {
      const payload =
        /** @type {{ tool_name?: unknown, tool_input?: { command?: string, file_path?: unknown, notebook_path?: unknown }, agent_id?: string, cwd?: unknown, session_id?: unknown }} */ (
          JSON.parse(input)
        );
      cmd = payload.tool_input?.command;
      toolName = String(payload.tool_name);
      editPath = payload.tool_input?.file_path ?? payload.tool_input?.notebook_path ?? "";
      toolInput = payload.tool_input;
      // Only a JSON string names a folder; anything else is "no project" → every action asks.
      // A NUL cannot be part of a real path, and a C-string API would cut the value at it — the
      // cut prefix could name a real project that allows. It is "no project" too.
      cwd = typeof payload.cwd === "string" && !payload.cwd.includes("\0") ? payload.cwd : "";
      // The ROLE rules below are the layer's, and they must hold on this surface too — this is the
      // surface with no layer behind it. Reading agent_id here is not the sub-agent EXEMPTION the
      // role gate beside this file applies; it is the opposite, the thing that keeps a worker's
      // push a hard denial instead of a prompt somebody can approve.
      isSubagent = typeof payload.agent_id === "string" && payload.agent_id.length > 0;
      session = payload.session_id;
    } catch {
      process.exit(0); // unparseable payload → never block
    }
    // A change to framework code from a project session (#299), before anything else is judged.
    await frameworkCodeGate(toolName, toolInput, /** @type {string} */ (cwd));
    // No command: not a Bash call. An edit or read tool meets the state-file refusal; anything else exits.
    if (typeof cmd !== "string" || !cmd) {
      await stateFileGate(toolName, editPath, /** @type {string} */ (cwd), isSubagent, toolInput, session); // prettier-ignore
      process.exit(0);
    }

    // The reason is tracked, not just the failure. "Unreachable" and "loaded but missing an export"
    // are different repairs — one is a path problem, the other a version-skewed hook/module pair.
    const { helper, why: helperWhy } = await loadPolicyHelper();
    const { m, root: FRAMEWORK_DIR, why } = await loadMatchers(helper, helperWhy);
    if (!m) {
      // A raw issue write is still judged when the other matchers are blind: its classifier is
      // loaded on its own.
      const issueDenied = issueDenials(
        cmd,
        await loadIssueClassifier(FRAMEWORK_DIR),
        FRAMEWORK_DIR,
      );
      blindDecide(cmd, isSubagent, why, issueDenied);
      process.exit(0);
    }

    // The session's project and its policy, checked in ONE place. No project found, the shared
    // settings module unusable, the helper unusable, throwing or answering nonsense → every action
    // asks; `noProject` names the cause and rides along on the question.
    const { policy: p, projectDir, why: noProject } = await sessionPolicy(helper, cwd, why);

    // The command is read ONCE, by the shell reader, into every fact decided on below (#138):
    // text inside quotes is an argument, never a push, merge or anything else. A command nested
    // past the reader's depth budget has no facts: it is refused (#128).
    // The framework's `owner/name`, read at most once (git) for both the facts and the hand-merge rule.
    /** @type {{ repo: string | null } | null} */ let fwRepo = null;
    const readRepo = m.frameworkRepo
      ? { readRepo: (/** @type {string} */ d) => (fwRepo ??= { repo: m.frameworkRepo(d) }).repo }
      : {};
    let facts;
    try {
      // The project a `cd <dir> && git push …` must be a checkout of (#158): the resolved project
      // folder, as on the server and in the How-far check at the push below, so all name one push.
      facts = m.commandFactsAt(cmd, cwd, FRAMEWORK_DIR, { spendPatterns: p.spendPatterns, projectDir: projectDir || cwd, ...readRepo }); // prettier-ignore
    } catch (e) {
      const deep = tooDeepDeny(e);
      if (deep) deny(deep);
      throw e;
    }

    // Classify EVERYTHING before deciding. Returning on the first match meant a command like
    // `curl <metered endpoint> && git checkout -b x` asked only about the spend, and approving that
    // one prompt created the branch unasked. Same fix as the permission layer, same reason.
    // A raw issue write: DENY for the main agent and sub-agents alike, the same matcher and the
    // same message as the permission layer (issuekit writes on an issue).
    /** @type {string[]} */ const denials = facts.rawIssueWrite
      ? [m.rawIssueWriteDeny(facts.rawIssueWrite, path.join(FRAMEWORK_DIR, "ui", "server", "cli", "issuekit.js"))] // prettier-ignore
      : [];
    // A hand-typed `git worktree add`: DENY for every agent, the same matcher and message as the
    // session gate (issuekit makes worktrees). A denial wins, so it never reaches the branch ask.
    if (facts.worktreeAdd) denials.push(m.WORKTREE_ADD_DENY);
    /** @type {string[]} */ const questions = [];

    // The project's way of working, read once: it draws the routine line for push (does it land
    // on main?) and for branch creation (does the way sanction it?).
    // FAIL-CLOSED on the doctrine module (Codex impl review, 2026-08-21): a stale or malformed
    // branch-doctrine.js must gate, not relax, so "does not land on main" and "creation is
    // routine" are only trusted as literal booleans from the shared helpers.
    /** @type {(target: string | null) => boolean | null} */
    let reachesMain = () => null;
    let branchesRoutine = false;
    /** @type {() => unknown} the doctrine read below, for the How-far check at a push */
    let doctrineOf = () => null;
    try {
      const bd = await import(path.join(FRAMEWORK_DIR, "ui", "lib", "branch-doctrine.js"));
      if (typeof bd.readBranchModel === "function") {
        const doctrine = bd.readBranchModel(projectDir);
        doctrineOf = () => doctrine;
        if (typeof bd.deployReaching === "function")
          reachesMain = (target) => {
            const r = bd.deployReaching(target, doctrine);
            return r === true || r === false ? r : null;
          };
        if (typeof bd.branchCreationRoutine === "function")
          branchesRoutine = bd.branchCreationRoutine(doctrine) === true;
      }
    } catch {
      /* no doctrine → everything gates; fail-closed */
    }
    // A branch that would track a base (#197): DENY for every agent, the same check and message as
    // the session gate (issuekit worktree <N> makes the issue branch with no such link).
    const trackDenied = await trackDeny(
      FRAMEWORK_DIR,
      cmd,
      String(cwd || projectDir),
      doctrineOf(),
    );
    if (trackDenied) denials.push(trackDenied);
    // A record change an approved Design names (#333): DENY for every agent until the owner's Yes
    // on the record card.
    const recordsDenied = await recordsDeny(
      FRAMEWORK_DIR,
      cmd,
      String(cwd || projectDir),
      String(projectDir || cwd),
    );
    if (recordsDenied) denials.push(recordsDenied);

    if (facts.push) {
      // STATED BOUNDARY (Codex plan review, 2026-08-21): this surface cannot name the caller —
      // the payload carries only agent_id presence — so it enforces role COARSELY (sub vs main)
      // plus policy. Who may type a push (project session: the main session publishes with
      // mcp__ui__publish; plain terminal: senior-analyst + push-method) is enforced on the server
      // surface, where the pipeline and autonomous runs actually execute. Here, the branch model
      // still draws routine vs deploy-reaching, and policy governs the consequential half.
      let reaches = null;
      try {
        reaches = reachesMain(facts.pushTarget);
      } catch {
        /* a throwing helper gates; fail-closed */
      }
      // The issues' "How far" lines, read at the push itself (#151): push-check is not the only
      // way out. Loaded by the recorded framework root like every module here; a module that
      // cannot load or answers nonsense adds no refusal (today's decision stands). What the check
      // itself could not read (another push shape, an unreadable issue or line) asks (#151 T1).
      /** @type {string[]} */ let stops = [];
      /** @type {string[]} */ let unreadable = [];
      /** @type {string[]} */ let security = [];
      try {
        const ip = await import(
          path.join(FRAMEWORK_DIR, "ui", "server", "cli", "issuekit-push.js")
        );
        const got =
          typeof ip.pushContractStops === "function"
            ? ip.pushContractStops(cmd, cwd || projectDir, doctrineOf(), reaches, undefined, projectDir || cwd) // prettier-ignore
            : null;
        /** @param {unknown} a @returns {string[]} */
        const strings = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === "string") : []);
        stops = strings(got?.stops);
        unreadable = strings(got?.unreadable);
        security = strings(got?.security); // the security review of the pushed commit (#255)
      } catch {
        /* unreadable contract → today's decision */
      }
      const d = m.pushDecision(null, isSubagent, p.push, reaches, stops, unreadable, security);
      if (d.verdict === "deny") denials.push(d.message);
      else if (d.verdict === "ask") questions.push(d.message);

      // Only on a push, because that is the moment the schema and the code can part company. The
      // checker is the project's, and it runs here rather than in the permission layer because this
      // hook fires on EVERY surface — a terminal session would otherwise push ahead of its schema
      // with nothing watching.
      if (d.verdict !== "deny" && p.migrationPush === "ask" && p.migrationsPending) {
        // Loaded the same way the matchers are — by the RECORDED framework root, never a relative
        // path, so a copied plugin still finds it. A checker we cannot load is a broken opt-in, not
        // a clean bill of health.
        let checker = null;
        try {
          ({ migrationsPending: checker } = await import(
            path.join(FRAMEWORK_DIR, "ui", "lib", "migrations.js")
          ));
        } catch {
          /* reported as broken below */
        }
        // A configured checker with nowhere to run is a broken opt-in, and running it in the wrong
        // tree would answer confidently about a repository that has no migrations. Say so instead.
        const cwdOk = (() => {
          try {
            return statSync(projectDir).isDirectory();
          } catch {
            return false;
          }
        })();
        if (!cwdOk)
          questions.push(
            "A migration check is configured but the project directory could not be resolved " +
              `(${noProject || "it is not a directory"}), so nobody has verified whether this push ` +
              "ships code ahead of its schema.",
          );
        // Only with a VALID directory. existsSync says yes to a file, and a cwd that is not a
        // directory makes execSync throw before the checker runs — which this module reads as "no
        // verdict", so a broken binding would have looked exactly like a clean bill of health.
        const result =
          cwdOk && typeof checker === "function"
            ? checker(p.migrationsPending, projectDir)
            : {
                state: /** @type {const} */ ("broken"),
                detail: cwdOk ? "its checker module could not be loaded" : "",
              };
        if (result.state === "pending")
          questions.push(
            `MIGRATIONS ARE NOT APPLIED where this push lands, so pushing ships code ahead of the schema it needs:\n${result.detail}\n` +
              "Apply them first, or approve only if you know this push does not depend on them.",
          );
        else if (cwdOk && result.state === "broken")
          questions.push(
            `A migration check is configured but it did not run: ${result.detail}. Nobody has ` +
              "verified whether this push ships code ahead of its schema — fix the check, or " +
              "approve knowing it is unguarded.",
          );
      }
    }

    if (facts.frameworkMerge) {
      // A framework PR merge by any door but `issuekit pr merge`, whatever the merge policy says.
      denials.push(m.FRAMEWORK_MERGE_DENY);
    } else if (
      readRepo.readRepo &&
      (await handMergeInSession(
        m,
        cmd,
        String(cwd || projectDir),
        FRAMEWORK_DIR,
        readRepo.readRepo,
      ))
    ) {
      // A project PR merge typed by hand in a project-server session (#159): only the publish tool
      // merges one. A worker keeps its own refusal (mergeDecision's, as today).
      denials.push(isSubagent ? m.mergeDecision(null, true, p.merge).message : m.HAND_MERGE_DENY);
    } else if (facts.merge) {
      // Merge/promote: workers report merge-ready; the main loop rides policy.merge. Same shared
      // decision the permission layer uses — one definition, one answer.
      const d = m.mergeDecision(null, isSubagent, p.merge);
      if (d.verdict === "deny") denials.push(d.message);
      else if (d.verdict === "ask") questions.push(d.message);
    }

    // A dependency command (#179): the same ui/lib decision as the web gate. The approved Design
    // or the owner's Yes on the wait card runs it, the owner's No refuses it; anything else
    // refuses a worker (naming the tasks call that opens the card) and asks the main session.
    if (facts.deps) {
      const where = { installDir: String(cwd || projectDir), projectDir, isSubagent };
      const pkg = await packageVerdict(FRAMEWORK_DIR, cmd, where);
      if (pkg.verdict === "deny") denials.push(pkg.message);
      else if (pkg.verdict === "ask") questions.push(pkg.message);
    }

    // Asked of every caller, sub-agents included: a worker spending is not wrong because of who it
    // is, it is wrong because nobody agreed to the cost.
    if (p.spend === "ask" && facts.spend)
      questions.push(
        "This command SPENDS real credits against a metered API. Confirm the exact scope first — " +
          "how many calls, and whether one sample was validated before a batch. A repeat run to " +
          "chase a difference inside the noise floor is the failure this gate exists for.",
      );

    // The way of working is the standing answer: under a pull-request way, creating a branch
    // FOLLOWS the owner's setup answer, so it never asks; the prompt is for DEVIATIONS.
    if (p.branchCreate === "ask" && !branchesRoutine && facts.branchCreate)
      questions.push(
        "This creates a branch, and the project's way of working does not use branches " +
          "(push-to-main keeps none; no recorded way = nothing to check against — the " +
          "`waysOfWorking` block of `.xenomoon/settings.json`). " +
          "Listing, switching to an existing branch and deleting are untouched.",
      );

    // Why every action asked, when it did for a reason other than the project's own choice.
    decide(denials, questions, noProject && `Every action asks here: ${noProject}.`);

    process.exit(0);
  })();
});
