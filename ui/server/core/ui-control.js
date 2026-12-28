// Which in-process MCP tools are "UI-control" surfaces — they only mutate local state +
// broadcast to the browser (no real side effect), so canUseTool auto-allows them without
// the permission gate. Split out of session.js to keep makeCanUseTool's complexity (and
// that file's length) in check.
import { readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
// The matchers live in ui/lib because the PreToolUse hook enforces the SAME rules on the surface
// this layer cannot see — sub-agents, and terminal sessions with no server. Two copies would mean
// two answers to "is this a push", and the permissive one would be the one that ships.
// The command is read ONCE, by the shell reader, into facts (`commandFactsAt` → `readCommand`,
// #138); this file decides from the facts and never tests the command text itself.
import {
  pushDecision,
  mergeDecision,
  handMergeIn,
  SUBAGENT_MERGE_DENY,
  FRAMEWORK_MERGE_DENY,
  HAND_MERGE_DENY,
  rawIssueWriteDeny,
  WORKTREE_ADD_DENY,
} from "../../lib/consequential.js";
import { frameworkRepo, commandFactsAt } from "../../lib/framework-remote.js";
import { ShellTooDeep, lexSegments } from "../../lib/shell-read.js";
import { gitMutates } from "../../lib/consequential.read.js";
import { mainGitRoute } from "../../lib/main-git-route.js";
import { trackBaseDeny } from "../../lib/consequential.track.js";
import {
  readBranchModel,
  deployReaching,
  branchCreationRoutine,
} from "../../lib/branch-doctrine.js";
import { migrationsPending } from "../../lib/migrations.js";
import { SPAWN_TOOLS } from "../../lib/spawn-tools.js";
import { ONCE_BUTTONS, ownerWords, withOwnerWords } from "../../lib/permission-buttons.js";
import { pushContractStops } from "../cli/issuekit-push.js";
import {
  protectedStateFile,
  protectedStateDeny,
  protectedReadRefused,
  PROTECTED_READ_DENY,
  READ_TOOLS,
  realPathOr,
} from "../../lib/project-paths.js";
import { ownerBoardDir } from "../../lib/workspace.js";
import { packageDecision } from "../../lib/package-gate.js";
import {
  TASK_TOOL,
  ASK_TOOL,
  PROMOTE_TOOL,
  AUTONOMOUS_TOOL,
  EPIC_TOOL,
  LIBRARY_TOOL,
  EDIT_TOOLS,
  GENERIC_SUBAGENT_TYPES,
  FRAMEWORK_DIR,
  FRAMEWORK_PLUGIN_DIR,
  DOMAIN_PLUGIN_DIR,
  PROJECT_DIR,
  ISSUEKIT,
  getActionPolicy,
} from "./config.js";

// These get the calling agent stamped as `_by` so the server can attribute the record
// (task/question/promotion owner). The server overrides any model-supplied `_by`.
const STAMP_BY_TOOLS = new Set([TASK_TOOL, ASK_TOOL, PROMOTE_TOOL, LIBRARY_TOOL]);
// These auto-allow with no stamp. EPIC_TOOL writes the project's tracker, but it is the
// contract surface for that exact write (template-shaped, deterministic) — gating it would
// push agents back to freehand `gh` through Bash.
const PLAIN_ALLOW_TOOLS = new Set([AUTONOMOUS_TOOL, EPIC_TOOL]);

/** Auto-allow result for a UI-control tool, or null if `toolName` isn't one.
 * @param {string} toolName @param {Record<string, unknown>} input @param {string} agent */
export function uiControlAllow(toolName, input, agent) {
  if (STAMP_BY_TOOLS.has(toolName)) {
    // `_agentId` is set only by the sub-agent grant hook (#262): one the caller sent is dropped.
    const { _agentId: _dropped, ...rest } = input;
    return { behavior: /** @type {const} */ ("allow"), updatedInput: { ...rest, _by: agent } };
  }
  if (PLAIN_ALLOW_TOOLS.has(toolName))
    return { behavior: /** @type {const} */ ("allow"), updatedInput: input };
  return null;
}

const IMAGE_RE = /\.(png|jpe?g|webp|gif|bmp)$/i;

/** The stub returned when an image Read is refused — points at the numeric gate + disk frame. */
export const SCREENSHOT_STUB =
  "Image reads are GATED (a render/screenshot frame is token-heavy base64). Framework rule: never read a frame into chat — trust the NUMERIC/deterministic gate output instead. The image stays on disk for human inspection only. If a human genuinely must eyeball it, surface that via mcp__ui__ask with the issue number at the END of the pipeline.";

/** Is this a Read of an image file (a screenshot/render frame)? Such a Read floods context with
 * ~thousands of base64 tokens, so it is gated (human-approved / denied when headless), never at-will.
 * @param {string} toolName @param {unknown} input @returns {boolean} */
export function isImageRead(toolName, input) {
  if (toolName !== "Read") return false;
  const fp = /** @type {{ file_path?: unknown }} */ (input)?.file_path;
  return typeof fp === "string" && IMAGE_RE.test(fp);
}

/** @typedef {import("../../lib/types.js").WaitFor} WaitFor */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {{ session: { autonomousActive?: boolean }, waitFor: WaitFor, log: (dir: string, obj: OutMsg) => void, toolName: string, input: Record<string, unknown>, agent: string }} GateDeps */

/** Gate a screenshot/render-frame Read: deny outright when headless/autonomous (no human to
 * approve), else FORCE a human approval — never at-will. @param {GateDeps} d */
async function gateImageRead({ session, waitFor, log, toolName, input, agent }) {
  if (session.autonomousActive) {
    log("auto", { type: "permission", toolName, policy: "image-read-denied" });
    return { behavior: /** @type {const} */ ("deny"), message: SCREENSHOT_STUB };
  }
  const reply = await waitFor("permission", { toolName, input, agent, buttons: ONCE_BUTTONS });
  // Other (#288, #306): his words are a no; the agent gets them with the refusal.
  const words = ownerWords(reply);
  return reply.allow && !words
    ? { behavior: /** @type {const} */ ("allow"), updatedInput: input }
    : { behavior: /** @type {const} */ ("deny"), message: withOwnerWords(SCREENSHOT_STUB, words) };
}

// ── Orchestrator gates (D9-priors-beat-prose) ────────────────────────────────
// The main loop routes; it never implements. These denials are MECHANICAL — the
// instruction layer kept losing to the model's generic priors, so the affordance
// is removed instead of pleaded with. Sub-agents (agent !== "main") pass through.

/** The installed agent roster (agents/*.md basenames of the framework plugin, then of the
 * project's domain plugin; a missing folder adds nothing), cached per process.
 * @returns {string[]} */
let _roster = /** @type {string[] | null} */ (null);
function pipelineRoster() {
  if (_roster) return _roster;
  /** @type {Set<string>} */
  const names = new Set();
  for (const dir of [FRAMEWORK_PLUGIN_DIR, DOMAIN_PLUGIN_DIR]) {
    try {
      for (const f of readdirSync(join(dir, "agents")))
        if (f.endsWith(".md")) names.add(f.slice(0, -3));
    } catch {
      /* no agents folder in this plugin */
    }
  }
  _roster = [...names];
  return _roster;
}

/** Is `type` (a dispatch's `subagent_type`) an agent of the installed roster, the whole name:
 * bare `<name>`, or exactly `<plugin>:<name>` with `<plugin>` one of the two loaded plugins'
 * names (`xenomoon` for the framework's, the pack's folder name for the domain's)?
 * The main session's dispatch of one is a flow action that asks nothing (#158).
 * @param {unknown} type @returns {boolean} */
export function rosterAgent(type) {
  if (typeof type !== "string") return false;
  const parts = type.split(":");
  const plugins = ["xenomoon", basename(dirname(DOMAIN_PLUGIN_DIR))];
  const named = parts.length === 1 || (parts.length === 2 && plugins.includes(parts[0] ?? ""));
  return named && pipelineRoster().includes(parts.at(-1) ?? "");
}

// Raw issue WRITES (`gh issue` writes, `gh api` issue writes) are refused for EVERY agent by
// classifyConsequential below, with the `rawIssueWrite` fact of `readCommand` (ui/lib) —
// the one the hook uses too. READS are not: the orchestrator routes on labels and state.
//
// Consequential actions that are JUDGEMENT, not verification. These were three shell hooks; they
// are policy now (see getActionPolicy), because "should we add this dependency" and "is this the
// moment to publish" are questions for a human, not conditions a script can decide.
//
// Unlike orchestratorGate below, these apply to EVERY agent — and for push the rule is one: in
// this project session the orchestrator publishes with the publish tool (mcp__ui__publish), never
// a typed push; PUSH_AGENT + push-method is the plain terminal session's pusher; every other lane
// is routed to a ready-to-push report.
// State-mutating git: `gitMutates` (ui/lib/consequential.read.js), shared with the terminal hook
// block-main-loop-mutations.sh. Read verbs (status/log/diff/show/fetch/branch-list/worktree-list/
// rev-parse/ls-files) stay allowed — the orchestrator routes on them. `push` is deliberately NOT
// in it: every push decision — including the main loop's routing deny — is owned by
// classifyConsequential via pushDecision(), so there is exactly one answer per role. It is tested
// against ONE segment of the reader (`lexSegments`), never the raw command: a quoted `; git reset`
// inside an `issuekit commit -m` message is an argument, not a git call.

// Build/test/gate commands the main loop may never run itself. Live bite (2026-08-11): a
// developer agent died on the Bash timeout mid-gate and the Hive ran `pnpm -C worker
// validate` itself to "produce the receipt" — the exact absorb-the-worker's-job defection
// the spine forbids in prose. Verification belongs to the owning agent's context.
const BUILD_GATE_RE =
  /^\s*(rtk\s+)?((pnpm|npm|yarn|bun)\s+(-C\s+\S+\s+)?(run\s+)?(validate|test)\b|(npx\s+)?(vitest|jest|tsc|eslint)\b|(npx\s+)?playwright\s+test\b)/;

// NO DEFERRAL to the consequential-action hook, deliberately, and it cost two attempts to land here.
//
// An env marker was tried first — the server stamping "the layer is present" so the hook could
// stand down. Any nested process inherits it, so the hook went quiet in sessions this layer never
// mediates: the marker disabled the gate exactly where it was the only one.
//
// File-existence was tried next, this layer standing down when the hook ships. But "the file is on
// disk" is not "the gate ran": a hook that exits without a decision, or is skewed with the install,
// turns an action that needed approval into a silent allow — and it disables the fallback precisely
// when the hook may not be enforcing.
//
// So both layers judge what they can see. In a server session a consequential command can draw two
// prompts, which is a real cost paid knowingly: a duplicate question is a nuisance, a silent allow
// is the failure this whole file exists to prevent. The overlap is narrow anyway — the role gate
// already denies the main loop's mutating git, and the sub-agent DENIES below never reach a prompt
// at all.
// Hard ceiling for a Task dispatch brief; roomy enough for a real brief with a spec
// pointer + constraints, far below the re-specify-everything failure mode.
const MAX_DISPATCH_BRIEF_CHARS = 2500;

/** Does any segment of the command, as the reader splits it (`lexSegments`), match `re`? The
 * words are joined back with single spaces, so `re` is anchored at the segment's start.
 * @param {string} cmd @param {RegExp} re @returns {boolean} */
const anySegment = (cmd, re) => lexSegments(cmd).some((seg) => re.test(seg.join(" ")));

/** The ONE answer of this file to a command nested past the shell reader's depth budget (#128):
 * the reader throws `ShellTooDeep`, and an unreadable command is refused, never allowed on facts
 * it could not read. Any other error is rethrown. @param {unknown} e @returns {string} */
function tooDeepMessage(e) {
  if (!(e instanceof ShellTooDeep)) throw e;
  return (
    `This command is nested too deep to read (${e.message}), so it is refused. ` +
    "Write it with fewer substitutions or quotes nested one inside another."
  );
}

/** Deny message for a main-loop Bash command that bypasses the framework, or null.
 * Live bite (2026-08-01): the Hive hand-cranked `git commit` on the USER's working tree
 * to unblock a rebase — exactly the class the worktree-isolated developer owns.
 * @param {Record<string, unknown>} input @returns {string | null} */
function mainBashDenyMessage(input) {
  const cmd = /** @type {{ command?: unknown }} */ (input)?.command;
  if (typeof cmd !== "string") return null;
  try {
    return mainBashDenyFor(cmd);
  } catch (e) {
    return tooDeepMessage(e);
  }
}

/** `mainBashDenyMessage` on the command text; throws `ShellTooDeep` past the depth budget.
 * @param {string} cmd @returns {string | null} */
function mainBashDenyFor(cmd) {
  // No add+commit carve-out (#138): a typed `git add`/`git commit` is denied like every other
  // mutating git; commits go through `issuekit commit <N>`.
  // The text names ONE next step (#239), the same text the shell hook writes.
  if (lexSegments(cmd).some(gitMutates)) return mainGitRoute(cmd, { projectSession: true });
  if (anySegment(cmd, BUILD_GATE_RE))
    return (
      "Build/test gates are denied for the main loop — verification runs in the OWNING " +
      "agent's context and comes back as a receipt; producing the receipt yourself is " +
      "absorbing the worker's job. A stalled or timed-out agent is re-dispatched once with " +
      "the same brief (spine rule), never replaced by you. Known-long gates belong in the " +
      "builder's background Bash."
    );
  return null;
}

/** Sole edit carve-out for the main loop: the debrief signal log. The orchestrator's own
 * contract says the append is "deterministic, same turn, never skipped" (webapp
 * orchestrator.md) — a bookkeeping line, not implementation. Everything else delegates.
 * @param {Record<string, unknown>} input */
function isQueueAppend(input) {
  const fp = /** @type {{ file_path?: unknown }} */ (input)?.file_path;
  return typeof fp === "string" && fp.endsWith(".xenomoon/debrief-queue.md");
}

/** Deny main-loop calls that bypass the framework: direct edits (delegate instead),
 * generic subagents (the roster owns the work), mutating git and build gates. (Raw issue writes
 * are refused for every agent in classifyConsequential, not here.)
 * Returns a deny decision or null. @param {GateDeps} d */
export function orchestratorGate({ log, toolName, input, agent }) {
  if (agent !== "main") return null;
  const deny = (/** @type {string} */ message) => {
    log("auto", { type: "permission", toolName, policy: "orchestrator-gate" });
    return { behavior: /** @type {const} */ ("deny"), message };
  };
  if (EDIT_TOOLS.has(toolName) && !isQueueAppend(input)) {
    return deny(
      `Orchestrator never implements — main-loop ${toolName} is denied by the session. ` +
        `Dispatch the owning agent (installed roster: ${pipelineRoster().join(", ") || "see plugin/agents/"}) ` +
        "and let it make the change in its own context.",
    );
  }
  if (SPAWN_TOOLS.has(toolName)) {
    const type = /** @type {{ subagent_type?: unknown }} */ (input)?.subagent_type;
    if (typeof type === "string" && GENERIC_SUBAGENT_TYPES.has(type) && pipelineRoster().length) {
      return deny(
        `Generic agent "${type}" is denied — the installed roster owns this work ` +
          `(${pipelineRoster().join(", ")}). Dispatch the matching agent; discovery belongs ` +
          "to the owning agent, not a pre-dispatch scout.",
      );
    }
    // Over-long briefs re-specify what the worker should discover, and were the likely
    // cause of live agent stalls (2026-08-11: 400-700-word briefs repeated verbatim each
    // round). The spine already says hand work onward by file reference.
    const prompt = /** @type {{ prompt?: unknown }} */ (input)?.prompt;
    if (typeof prompt === "string" && prompt.length > MAX_DISPATCH_BRIEF_CHARS) {
      return deny(
        `Dispatch brief is ${prompt.length} chars (max ${MAX_DISPATCH_BRIEF_CHARS}) — briefs ` +
          "carry pointers, not payload. Pass file references (spec path, issue #, handoff " +
          "file under .xenomoon/handoffs/) and let the owning agent do its own discovery.",
      );
    }
  }
  if (toolName === "Bash") {
    const message = mainBashDenyMessage(input);
    if (message) return deny(message);
  }
  return null;
}

/** The migration check, added to the push question when a project has opted in. Split out so the
 * classifier stays under the complexity cap — and because this is the one check that SHELLS OUT,
 * which is worth keeping visible on its own.
 * @param {CommandFacts} facts @param {ReturnType<typeof getActionPolicy>} policy
 * @param {string[]} kinds @param {string[]} questions */
function migrationQuestion(facts, policy, kinds, questions) {
  if (!facts.push || policy.migrationPush !== "ask" || !policy.migrationsPending) return;
  const result = migrationsPending(policy.migrationsPending, PROJECT_DIR);
  if (result.state === "pending") {
    kinds.push("migrations");
    questions.push(
      `MIGRATIONS ARE NOT APPLIED where this push lands, so pushing ships code ahead of the schema it needs:\n${result.detail}\n` +
        "Apply them first, or approve only if you know this push does not depend on them.",
    );
  } else if (result.state === "broken") {
    kinds.push("migrations-broken");
    questions.push(
      `A migration check is configured but it did not run: ${result.detail}. Nobody has verified ` +
        "whether this push ships code ahead of its schema — fix the check, or approve knowing it " +
        "is unguarded.",
    );
  }
}

/** The framework's `owner/name` (null on `{ error }`), read once per server process on the first
 * merge-shaped command. @type {{ repo: string | null } | null} */
let fwRepo = null;
/** @param {string} dir @returns {string | null} */
const cachedFrameworkRepo = (dir) => (fwRepo ??= { repo: frameworkRepo(dir) }).repo;

/** @typedef {import("../../lib/consequential.read.js").CommandFacts} CommandFacts */

// The text's home is consequential.js (the hook refuses with it too); re-exported for callers here.
export { HAND_MERGE_DENY };

/** Does `cmd`, run in the project, merge a pull request that is not the framework's
 * (`handMergeIn` → `projectPrMergeIn`, #159)? In a project session only the publish tool merges one; the
 * framework's own door (`issuekit pr merge` on the framework repo) and `issuekit promote` stay
 * under policy.merge. Called on a command `commandFacts` already read, so it cannot throw.
 * @param {string} cmd @returns {boolean} */
function handMerge(cmd) {
  const real = (/** @type {string} */ p) => realPathOr(p, (x) => x);
  return handMergeIn(cmd, PROJECT_DIR, FRAMEWORK_DIR, cachedFrameworkRepo, real);
}

/** Every fact of this command, read ONCE: the shared `commandFactsAt` the hook also calls; the
 * session's folder here is the project. @param {string} cmd
 * @param {ReturnType<typeof getActionPolicy>} policy @returns {CommandFacts} */
function commandFacts(cmd, policy) {
  return commandFactsAt(cmd, PROJECT_DIR, FRAMEWORK_DIR, {
    readRepo: cachedFrameworkRepo,
    spendPatterns: policy.spendPatterns,
  });
}

/** Which consequential things does ONE command do? Every category is classified BEFORE anything is
 * decided — returning on the first match meant `git push && npm install lodash` asked only about
 * the push, and approving that single prompt ran the install unasked.
 * @param {string} cmd @param {ReturnType<typeof getActionPolicy>} policy @param {string} agent
 * @returns {{ denials: string[], questions: string[], kinds: string[] }} */
export function classifyConsequential(cmd, policy, agent) {
  let facts;
  try {
    facts = commandFacts(cmd, policy);
  } catch (e) {
    return { denials: [tooDeepMessage(e)], questions: [], kinds: [] };
  }
  return classifyFacts(facts, policy, agent, cmd);
}

/** A dependency command (#179): `packageDecision`, the one rule the hook shares. One the approved
 * Design names, or the owner's Yes on its wait card, runs; the owner's No refuses; anything else
 * refuses a worker (naming the tasks call that opens the card) and asks the main session. This
 * surface has no Bash cwd, so a bare install is read in the project and `cd <checkout> && <install>`
 * names the folder.
 * @param {string} cmd @param {boolean} isSubagent
 * @param {{ denials: string[], questions: string[], kinds: string[] }} out */
function depsVerdict(cmd, isSubagent, { denials, questions, kinds }) {
  const where = { installDir: PROJECT_DIR, projectDir: PROJECT_DIR, isSubagent };
  const d = packageDecision(cmd, where);
  if (d.verdict === "deny") denials.push(d.message);
  else if (d.verdict === "ask") {
    kinds.push("dependencies");
    questions.push(d.message);
  }
}

/** `classifyConsequential` on a command already read into its facts.
 * @param {CommandFacts} facts @param {ReturnType<typeof getActionPolicy>} policy
 * @param {string} agent @param {string} cmd the command the facts were read from
 * @returns {{ denials: string[], questions: string[], kinds: string[] }} */
function classifyFacts(facts, policy, agent, cmd) {
  /** @type {string[]} */ const denials = [];
  /** @type {string[]} */ const questions = [];
  /** @type {string[]} */ const kinds = [];
  const isSubagent = agent !== "main";
  // The way of working (`.xenomoon/settings.json` `waysOfWorking`), read once per classification:
  // it draws the routine line for both push (lands on main?) and branch creation (sanctioned?),
  // and names the bases no branch may track (#197).
  const doctrine = readBranchModel(PROJECT_DIR);
  const worktreeAdd = everyAgentDenials(facts, denials, cmd, doctrine);
  let pushDenied = false;

  if (facts.push) {
    // Exactly one lane publishes. This surface knows the caller by name, so the decision is
    // three-way: the push lane rides the way of working + policy.push, the main loop gets the
    // routing deny (call the publish tool), every other lane gets the report-ready deny. The way of
    // working (the owner's setup answer) draws routine vs lands-on-main — fail-closed: only the
    // strict routine shape targeting a branch other than main is routine.
    const reaches = deployReaching(facts.pushTarget, doctrine);
    // The issues' "How far" lines, read at the push itself (#151): push-check is not the only way out.
    const c = pushContractStops(cmd, PROJECT_DIR, doctrine, reaches);
    const d = pushDecision(agent, isSubagent, policy.push, reaches, c.stops, c.unreadable, c.security); // prettier-ignore
    if (d.verdict === "deny") {
      // The main session's push refusal names its one next step (#239): force push → the card.
      denials.push(agent === "main" ? mainGitRoute(cmd, { projectSession: true }) : d.message);
      pushDenied = true;
    } else if (d.verdict === "ask") {
      kinds.push("push");
      questions.push(d.message);
    }
  }

  mergeVerdict({ facts, cmd, agent, isSubagent, policy }, denials, questions, kinds);

  if (facts.deps) depsVerdict(cmd, isSubagent, { denials, questions, kinds });

  // Money. Unlike the others this is not about history or the lockfile — it is a balance that does
  // not come back. A live project watched an agent drain a prepay balance in one session because
  // `Bash(curl *)` and `Bash(node *)` are allow-listed, and only an ask overrides an allow rule.
  // Asked of every caller, sub-agents included: a worker spending is not wrong because of who it
  // is, it is wrong because nobody agreed to the cost.
  if (policy.spend === "ask" && facts.spend) {
    kinds.push("spend");
    questions.push(
      "This command SPENDS real credits against a metered API. Confirm the exact scope first — how " +
        "many calls, and whether one sample was validated before a batch. A repeat run to chase a " +
        "difference inside the noise floor is the failure this gate exists for.",
    );
  }

  // Never on a DENIED push (Codex impl review, 2026-08-21): the checker SHELLS OUT to a
  // project-defined script, and a command that will be refused anyway must not run it.
  if (!pushDenied) migrationQuestion(facts, policy, kinds, questions);

  // A worktree add is refused outright, so it never reaches the branch-creation question.
  if (!worktreeAdd) branchCreateQuestion(facts, policy, doctrine, kinds, questions);

  // Denials win: nothing runs, so the questions are moot.
  return { denials, questions, kinds };
}

/** The merge part of `classifyFacts`, split out for the complexity cap: a framework PR merge by
 * another door is refused; a project PR merge typed by hand is refused (#159); any other merge or
 * promote rides policy.merge (workers report merge-ready).
 * @param {{ facts: CommandFacts, cmd: string, agent: string, isSubagent: boolean, policy: ReturnType<typeof getActionPolicy> }} c
 * @param {string[]} denials @param {string[]} questions @param {string[]} kinds */
function mergeVerdict({ facts, cmd, agent, isSubagent, policy }, denials, questions, kinds) {
  if (facts.frameworkMerge) {
    // A framework PR merge by any door but `issuekit pr merge`, whatever the merge policy says.
    denials.push(FRAMEWORK_MERGE_DENY);
  } else if (handMerge(cmd)) {
    // The project's PR merges only through the publish tool (#159), whatever policy.merge says.
    denials.push(isSubagent ? SUBAGENT_MERGE_DENY : HAND_MERGE_DENY);
  } else if (facts.merge) {
    const d = mergeDecision(agent, isSubagent, policy.merge);
    if (d.verdict === "deny") denials.push(d.message);
    else if (d.verdict === "ask") {
      kinds.push("merge");
      questions.push(d.message);
    }
  }
}

/** The denials that hold for EVERY agent (main loop and sub-agents alike), each naming the
 * issuekit verb that does the job: a raw issue write, a hand-typed `git worktree add`
 * (`issuekit worktree <N>` is the only way to make one) and a branch that would track a base
 * (#197, `issuekit worktree <N>` again). Split out to keep the classifier under the complexity cap.
 * @param {CommandFacts} facts @param {string[]} denials @param {string} cmd
 * @param {ReturnType<typeof readBranchModel>} doctrine @returns {boolean} true when it is a worktree add */
function everyAgentDenials(facts, denials, cmd, doctrine) {
  if (facts.rawIssueWrite) denials.push(rawIssueWriteDeny(facts.rawIssueWrite, ISSUEKIT));
  if (facts.worktreeAdd) denials.push(WORKTREE_ADD_DENY);
  const track = trackBaseDeny(cmd, PROJECT_DIR, [doctrine?.prod ?? "", doctrine?.dev ?? ""]);
  if (track) denials.push(track);
  return facts.worktreeAdd;
}

/** The branch-creation question — asked only for DEVIATIONS. The way of working is the standing
 * answer (live bite 2026-08-21): when each change goes on its own branch and a pull request,
 * creating a branch FOLLOWS the owner's setup answer, so it never asks; pushing straight to main
 * keeps no branches, and no recorded way gives nothing to check, so those gate. Split out to keep
 * the classifier under the complexity cap.
 * @param {CommandFacts} facts @param {ReturnType<typeof getActionPolicy>} policy
 * @param {ReturnType<typeof readBranchModel>} doctrine
 * @param {string[]} kinds @param {string[]} questions */
function branchCreateQuestion(facts, policy, doctrine, kinds, questions) {
  if (!facts.branchCreate) return;
  if (policy.branchCreate !== "ask" || branchCreationRoutine(doctrine)) return;
  kinds.push("branch-create");
  questions.push(
    "This creates a branch, and the project's way of working does not use branches (changes " +
      "are pushed straight to main, or no way is recorded yet — `.xenomoon/settings.json` " +
      "`waysOfWorking`). " +
      "Listing, switching to an existing branch and deleting are untouched.",
  );
}

/**
 * Push, merge, dependency changes and branch creation — the consequential actions. Every agent
 * passes through here, because "exactly one lane publishes" is the whole point: the push lane
 * rides policy, the orchestrator is routed to the publish tool (mcp__ui__publish), every other
 * lane to a report.
 *
 * There is no "ask" verdict at this layer: the SDK's PermissionResult is allow or deny. An ASK is
 * therefore a real round-trip to the human (`waitFor("permission", …)`), which is also what makes
 * it honest — the prompt cannot be satisfied by a session policy that happens to auto-allow.
 *
 * @param {GateDeps} d
 * @returns {Promise<{ behavior: "deny", message: string } | { behavior: "allow", updatedInput: Record<string, unknown> } | null>}
 */
async function consequentialActionGate({ session, waitFor, log, toolName, input, agent }) {
  if (toolName !== "Bash") return null;
  const cmd = /** @type {{ command?: unknown }} */ (input)?.command;
  if (typeof cmd !== "string") return null;
  const policy = getActionPolicy();
  // Identity misses in agent tracking read as "main" (session-permissions.js) and fail SAFE into
  // the routing deny — log push-shaped commands with the resolved agent so a miss is findable.
  let facts;
  try {
    facts = commandFacts(cmd, policy);
  } catch (e) {
    return { behavior: /** @type {const} */ ("deny"), message: tooDeepMessage(e) };
  }
  if (facts.push) log("auto", { type: "permission", toolName, policy: `push-${agent}` });

  /** @param {string} message */
  const deny = (message) => ({ behavior: /** @type {const} */ ("deny"), message });
  /** A human decides, right now. Autonomous runs cannot answer, so they are refused instead.
   * @param {string} what @param {string} message */
  const askHuman = async (what, message) => {
    if (session.autonomousActive) {
      log("auto", { type: "permission", toolName, policy: `${what}-denied-autonomous` });
      return deny(`${message} (An autonomous run cannot answer this, so it is refused.)`);
    }
    // The REASON travels with the question. Without it the card shows only the command, and the
    // classification this gate just did — "this one command does 4 consequential things" — is
    // computed and thrown away, leaving the human to approve a metered API call with no idea it
    // costs anything.
    const card = { toolName, input, agent, reason: message, buttons: ONCE_BUTTONS };
    const reply = await waitFor("permission", card);
    // Other (#288): his words are a no; the agent gets them with the refusal.
    const words = ownerWords(reply);
    return reply.allow && !words
      ? { behavior: /** @type {const} */ ("allow"), updatedInput: input }
      : deny(withOwnerWords(message, words));
  };

  const { denials, questions, kinds } = classifyFacts(facts, policy, agent, cmd);
  if (denials.length) return deny(denials.join("\n\n"));
  if (questions.length)
    return askHuman(
      kinds.join("+"),
      questions.length === 1
        ? (questions[0] ?? "")
        : `This ONE command does ${questions.length} consequential things — approving it approves all of them:\n\n` +
            questions.map((q) => `• ${q}`).join("\n\n"),
    );
  // A push that passed every refusal and question above (only the push lane's can, #158) is
  // allowed here: falling through would show the owner the generic card for a routine push.
  if (facts.push) return { behavior: /** @type {const} */ ("allow"), updatedInput: input };

  return null;
}

/** Deterministic pre-gates run BEFORE the permission policy: the consequential-action gate (push / dependencies / branch creation, every agent), the
 * orchestrator role gate
 * (main loop never implements / never goes generic / never freehands the tracker) and the
 * screenshot read gate. Returns a decision to short-circuit, or null to fall through.
 * Keeps makeCanUseTool's arrow under the complexity cap and its file under the line cap.
 * @param {GateDeps} d */
export async function preToolGate({ session, waitFor, log, toolName, input, agent }) {
  // Framework-owned state (tasks.json, settings.json): no agent edits it directly, whatever the
  // policy. The hook applies the same predicate on the surface this layer cannot see.
  if (EDIT_TOOLS.has(toolName)) {
    const fp = /** @type {{ file_path?: unknown, notebook_path?: unknown }} */ (input);
    const name = protectedStateFile(
      fp?.file_path ?? fp?.notebook_path,
      PROJECT_DIR,
      PROJECT_DIR,
      ownerBoardDir(PROJECT_DIR, { lenient: true }),
    );
    if (name) {
      log("auto", { type: "permission", toolName, policy: "state-file-deny" });
      return { behavior: /** @type {const} */ ("deny"), message: protectedStateDeny(name) };
    }
  }
  if (
    READ_TOOLS.has(toolName) &&
    protectedReadRefused(toolName, input, PROJECT_DIR, PROJECT_DIR, ownerBoardDir(PROJECT_DIR, { lenient: true })) // prettier-ignore
  ) {
    log("auto", { type: "permission", toolName, policy: "state-file-deny" });
    return { behavior: /** @type {const} */ ("deny"), message: PROTECTED_READ_DENY };
  }
  const consequential = await consequentialActionGate({
    session,
    waitFor,
    log,
    toolName,
    input,
    agent,
  });
  if (consequential) return consequential;
  const role = orchestratorGate({ session, waitFor, log, toolName, input, agent });
  if (role) return role;
  if (isImageRead(toolName, input))
    return gateImageRead({ session, waitFor, log, toolName, input, agent });
  return null;
}
