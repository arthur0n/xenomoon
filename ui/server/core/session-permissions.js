// The session's permission layer, extracted from session.js (line cap): the canUseTool
// approver plus the inline-ask gates. Pure functions over explicit dependencies — the
// per-connection mutable state (session, sessionAllowed, pending) stays in session.js.
import { uiControlAllow, preToolGate, rosterAgent } from "./ui-control.js";
import { features } from "./feature-port.js";
import { SPAWN_TOOLS } from "../../lib/spawn-tools.js";
import {
  ALWAYS_BUTTONS,
  PASS_TOOL,
  ownerWords,
  withOwnerWords,
} from "../../lib/permission-buttons.js";
import {
  CODEX_TOOL,
  DESIGN_TOOL,
  EDIT_TOOLS,
  FORM_TOOL,
  HERMES_TOOL,
  KIMI_TOOL,
  PROJECT_DIR,
  TASK_TOOL,
} from "./config.js";
import { ancestryOf } from "./session-stream-tracker.js";
import { bareAgent } from "../../lib/consequential.js";
import { mainCheckoutEditDeny } from "../../lib/main-checkout-edit.js";
import { libraryRecordDeny } from "../../lib/library-paths.js";
import { ownFolderGate } from "./own-folder-gate.js";
import { RESTART_SUB_REFUSED } from "../../lib/question-preset.js";

/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("../../lib/types.js").WaitFor} WaitFor */
/** @typedef {import("./session.js").SessionState} SessionState */

/** One-channel guard for inline asks: if any question in an `AskUserQuestion` call
 * matches an already-open board question (filed via `mcp__ui__ask`), return a deny
 * result pointing at it; else null. Stops a second, divergent record (t224/t140). The ask
 * tool's chat card (#151 row 10) is that same record shown in the chat: it is sent by the tool,
 * never through this approver, and answered through the board's answer op, so nothing here
 * stands in its way; only a free inline copy of it is refused.
 * @param {unknown} input @returns {{ behavior: "deny", message: string } | null} */
function denyIfQuestionOpen(input) {
  if (!input || typeof input !== "object") return null;
  const raw = /** @type {{ questions?: unknown }} */ (input).questions;
  const questions = /** @type {Array<{ question?: unknown }>} */ (Array.isArray(raw) ? raw : []);
  for (const q of questions) {
    const text = q && typeof q.question === "string" ? q.question : "";
    const open = text ? features().tasks.findOpenQuestion(text) : undefined;
    if (open) {
      return {
        behavior: /** @type {const} */ ("deny"),
        message:
          `A question on this decision is already open on the board (${open.id}: "${open.title}"), ` +
          "shown there or as a card in the chat. Don't ask inline — its answer will arrive as a " +
          "turn. Wait for it, or act on your best judgment.",
      };
    }
  }
  return null;
}

/** Why the built-in question tool is refused in a project session (#112): it shows the owner no
 * card and names no issue, so the question gate cannot judge it. */
export const ASK_BUILTIN_REFUSED =
  "AskUserQuestion is refused in a project session: it gives the owner no card. Use " +
  "mcp__ui__ask with the issue number (issue: <N>) of the issue the question is about.";

/** Decide an inline `AskUserQuestion`: a copy of a question already open on the board is denied
 * pointing at it (one-channel guard); every other one is denied with ASK_BUILTIN_REFUSED.
 * @param {unknown} input */
function handleAskQuestion(input) {
  return (
    denyIfQuestionOpen(input) ?? {
      behavior: /** @type {const} */ ("deny"),
      message: ASK_BUILTIN_REFUSED,
    }
  );
}

/** @typedef {{ push: (toolName: string, agent: string, toolUseId: string) => void, take: (toolName: string, extra?: unknown) => string, pending: (toolName: string) => string[] }} CallerQueue */

/** The owner pass tool (#173); its name lives beside the card buttons, which the page reads too. */
export { PASS_TOOL };

/** The tool that rejects a Publish review finding (#162). Not in config.js (at its line cap). */
export const REJECT_FINDING_TOOL = "mcp__ui__reject_finding";

/** The tools whose handler needs the label of the agent that called it (the screen shows it; the
 * pass tool runs only for "main"). */
const LABELLED_TOOLS = new Set([FORM_TOOL, DESIGN_TOOL, PASS_TOOL, REJECT_FINDING_TOOL]);

/** Most labels kept per tool. A label whose call never reaches its handler (the MCP layer rejects
 * the input by schema first) stays behind until it is pushed out from the old end. */
export const CALLER_CAP = 50;

/** The label a handler shows when it cannot be tied to its own stored label: no tool_use id on the
 * request, or no label stored under that id. Never another call's label, never "main". */
export const UNKNOWN_CALLER = "unknown";

/** The MCP `_meta` key under which the Claude Code CLI names the tool_use a `tools/call` serves
 * (the same id canUseTool gets as `opts.toolUseID`). */
const TOOL_USE_META = "claudecode/toolUseId";

/** The tool_use id the CLI put on a tools/call, as the MCP SDK hands it to a tool handler
 * (`extra._meta`). Undefined when it is not there. @param {unknown} extra */
function toolUseIdOf(extra) {
  const meta = /** @type {{ _meta?: Record<string, unknown> } | undefined} */ (extra)?._meta;
  const id = meta?.[TOOL_USE_META];
  return typeof id === "string" ? id : undefined;
}

/** The one handoff of a caller label from canUseTool to the tool handler: canUseTool stores the
 * label of an ALLOWED call under its tool_use id, the handler takes the label of its own tool_use
 * id first thing (read from the request's `_meta`). A label is tied to its call, never to a place
 * in a queue: a call that never reaches its handler leaves a label no other call can take. One
 * store per tool, bounded by CALLER_CAP. A handler without a tool_use id, or whose id has no label,
 * gets UNKNOWN_CALLER: there is no positional fallback.
 * @returns {CallerQueue} */
export function makeCallerQueue() {
  /** @type {Map<string, Map<string, string>>} */
  const byTool = new Map();
  /** @param {string} toolName @returns {Map<string, string>} */
  const store = (toolName) => {
    /** @type {Map<string, string>} */
    const s = byTool.get(toolName) ?? new Map();
    byTool.set(toolName, s);
    return s;
  };
  return {
    push: (toolName, agent, toolUseId) => {
      const s = store(toolName);
      s.set(toolUseId, agent);
      // Evicts the oldest stored label (its call may not have reached its handler yet); that call's
      // screen then shows UNKNOWN_CALLER, never "main" and never another call's label.
      if (s.size > CALLER_CAP) s.delete(/** @type {string} */ (s.keys().next().value));
    },
    take: (toolName, extra) => {
      const id = toolUseIdOf(extra);
      if (id === undefined) return UNKNOWN_CALLER;
      const s = store(toolName);
      const agent = s.get(id);
      s.delete(id);
      return agent ?? UNKNOWN_CALLER;
    },
    pending: (toolName) => [...store(toolName).values()],
  };
}

/** The agent that writes the Design, the sub-agent allowed to call the design tool's design and
 * findings ops, bare or in the plugin's namespace (`xenomoon:senior-analyst`, the name the
 * orchestrator dispatches). */
export const DESIGN_AGENT = "senior-analyst";

/** The agent that drops business findings (#123): it may call the design tool's ops "drop" and "undrop" only. */
export const PRODUCT_AGENT = "product-owner";

/** @typedef {{ agent: string, label: string, sub: boolean, background: boolean, unknown: boolean }} Caller */

/** Who raised a tool call: the stream tracker's label ("main" when it never saw the call), whether
 * it is a sub-agent (labelled so, OR the SDK names a sub-agent context with `agentID`: a
 * backgrounded worker's tool_use can miss agentByTool and read as "main"), whether its agent was
 * started in the background, and whether the tracker cannot tell (its parent spawn is unknown).
 * @param {Map<string, string>} agentByTool @param {{ toolUseID: string, agentID?: string }} opts
 * @returns {Caller} */
export function callerOf(agentByTool, opts) {
  const agent = agentByTool.get(opts.toolUseID) ?? "main";
  const ancestry = ancestryOf(opts.toolUseID);
  const sub = agent !== "main" || !!opts.agentID;
  return {
    agent,
    // What a screen shows: a sub-agent the tracker never saw reads as "main", so it says unknown.
    label: sub && agent === "main" ? UNKNOWN_CALLER : agent,
    sub,
    background: ancestry === "bg",
    unknown: ancestry === "unknown",
  };
}

/** @param {string} message */
const deny = (message) => ({ behavior: /** @type {const} */ ("deny"), message });

/** Where a caller stands against a rule that allows the main session plus one agent type started
 * in the foreground: "main", "other" (another agent, or an untracked worker), "background",
 * "unknown" (its start cannot be placed: fails closed) or "ok". The one caller check of the design
 * and research-check rules; the agent is compared on its bare name, so a namespaced type matches. @param {Caller} caller @param {readonly string[]} types
 * @returns {"main" | "other" | "background" | "unknown" | "ok"} */
function foregroundRank({ agent, sub, background, unknown }, types) {
  if (!sub) return "main";
  if (!types.includes(bareAgent(agent))) return "other";
  if (background) return "background";
  if (unknown) return "unknown";
  return "ok";
}

/** @param {string} agent */
const who = (agent) => (agent === "main" ? "an untracked background worker" : agent);

/** The Design tool's decision: the main session, every op; ops `drop` and `undrop`, the product-owner or the
 * Design agent, foreground or background (the tool refuses a main-session drop); the product-owner,
 * no other op; the foreground Design agent, ops `design` and `findings` only (the main session
 * publishes); every other caller refused. A Design agent whose start the tracker cannot place is
 * refused design and findings (fails closed).
 * @param {Caller} caller @param {Record<string, unknown>} input */
function designDecision(caller, input) {
  const allow = { behavior: /** @type {const} */ ("allow"), updatedInput: input };
  const rank = foregroundRank(caller, [DESIGN_AGENT]);
  if (rank === "main") return allow;
  const bare = bareAgent(caller.agent);
  // #123: the product-owner and the senior-analyst both drop findings, and the orchestrator starts
  // them together, so either may run in the background: op "drop" does not ask for the foreground.
  // Op "undrop" (#214) has the same callers.
  if (input.op === "drop" || input.op === "undrop") {
    if (bare === PRODUCT_AGENT || bare === DESIGN_AGENT) return allow;
    return deny(
      `Op "${String(input.op)}" is called by the ${PRODUCT_AGENT} (business findings) or the ${DESIGN_AGENT} ` +
        `(tech findings) only (this call: ${who(caller.agent)}). Do not call it: return your ` +
        "work to the agent that called you.",
    );
  }
  if (bare === PRODUCT_AGENT)
    return deny(
      `The ${PRODUCT_AGENT} may only drop business findings with op "drop" (or undo it with op ` +
        `"undrop") of the design tool. ` +
        `Op "${String(input.op)}" belongs to the ${DESIGN_AGENT} (Stop 1, op "design") or the main ` +
        'session (the Design attack, Stop 2 with op "findings", and op "publish"): return your ' +
        "work to the agent that called you.",
    );
  if (rank === "other")
    return deny(
      `The design tool is called by the main session or the foreground ${DESIGN_AGENT} only ` +
        `(this call: ${who(caller.agent)}). Do not ` +
        "call it: return your work to the agent that called you.",
    );
  if (rank === "background")
    return deny(
      `The Design step runs in the foreground: a ${DESIGN_AGENT} started in the background ` +
        "may not call the design tool. Return your work to the caller; the Design step is run " +
        "again in the foreground.",
    );
  if (rank === "unknown")
    return deny(
      `This ${DESIGN_AGENT} cannot be shown to have been started in the foreground, so it may ` +
        "not call the design tool. The Design step must be started in the foreground by the " +
        "main session: return your work to the caller.",
    );
  if (input.op === "design" || input.op === "findings") return allow;
  return deny(
    `The ${DESIGN_AGENT} shows Stop 1 (op "design") only; the main session runs the Design ` +
      'attack, shows Stop 2 (op "findings") and publishes. Return the approved Design to the ' +
      "main session.",
  );
}

/** The fact-check tool (#119): it writes the check into the answer's file and decides whether the
 * answer may be used. Not in config.js (outside this change). */
export const RESEARCH_CHECK_TOOL = "mcp__ui__research_check";

/** The one sub-agent allowed to call the fact-check tool, bare or in the plugin's namespace. */
export const FACT_AGENT = "fact-checker";

/** The fact-check tool's decision: the main session and a foreground fact-checker are allowed with
 * no prompt; another agent, a background fact-checker, or one whose start is unknown is refused, so
 * no other agent can mark an answer as checked. @param {Caller} caller
 * @param {Record<string, unknown>} input */
function researchCheckDecision(caller, input) {
  const rank = foregroundRank(caller, [FACT_AGENT]);
  if (rank === "main" || rank === "ok")
    return { behavior: /** @type {const} */ ("allow"), updatedInput: input };
  const reason = {
    other: who(caller.agent),
    background: `a ${FACT_AGENT} started in the background`,
    unknown: `a ${FACT_AGENT} that cannot be shown to have been started in the foreground`,
  }[rank];
  return deny(
    `${RESEARCH_CHECK_TOOL} is called by the main session or a ${FACT_AGENT} started in the ` +
      `foreground only (this call: ${reason}). Do not call it: return your work to the agent ` +
      `that called you; the main session dispatches the ${FACT_AGENT} in the foreground.`,
  );
}

/** The publish tool (#159). Not in config.js (at its line cap). */
export const PUBLISH_TOOL = "mcp__ui__publish";

/** What a sub-agent is told when it calls the publish tool. */
export const PUBLISH_SUB_REFUSED =
  "Only the orchestrator publishes. Report back; the orchestrator calls the publish tool.";

/** The publish tool's decision: the main session with no approval card (the tool itself checks
 * How far and the review receipt through the verbs it runs; a card would be the owner approving
 * again what How far already approved, #158); every sub-agent, foreground or background, refused.
 * @param {Caller} caller @param {Record<string, unknown>} input */
function publishDecision(caller, input) {
  if (caller.sub) return deny(PUBLISH_SUB_REFUSED);
  return { behavior: /** @type {const} */ ("allow"), updatedInput: input };
}

/** The review-comments tool (#165). Not in config.js (at its line cap). */
export const PR_COMMENTS_TOOL = "mcp__ui__pr_comments";

/** What a sub-agent is told when it calls the review-comments tool. */
export const PR_COMMENTS_SUB_REFUSED =
  "Only the orchestrator runs the review-comments tool. Report back; the orchestrator calls it.";

/** What every caller but the senior-analyst is told by the reject tool (#162). */
export const REJECT_REFUSED = `Only the ${DESIGN_AGENT}, started in the foreground by the orchestrator to judge the Publish review's findings, may reject a finding. Do not call it: report back.`; // prettier-ignore

/** The reject tool's decision: the senior-analyst started in the foreground (foregroundRank, as
 * the design tool); the main session, every other agent, a background one or one whose start is
 * unknown refused (the handler checks its label again). @param {Caller} caller
 * @param {Record<string, unknown>} input */
function rejectDecision(caller, input) {
  if (foregroundRank(caller, [DESIGN_AGENT]) === "ok")
    return { behavior: /** @type {const} */ ("allow"), updatedInput: input };
  return deny(`${REJECT_REFUSED} (this call: ${caller.sub ? who(caller.agent) : "the orchestrator"})`); // prettier-ignore
}

/** What a sub-agent is told when it calls the owner pass tool (#173). */
export const PASS_SUB_REFUSED =
  "Only the orchestrator asks for an owner pass. Report back what was refused; the orchestrator calls the pass.";

/** What a sub-agent is told when it calls the tasks tool's op `pause` or `continue` (#159); the
 * sub-agent hook (allow-subagent-ui-control.sh) refuses with the same text. */
export const PAUSE_SUB_REFUSED =
  "Only the orchestrator pauses or continues, on the owner's word. Report back.";

/** The tasks tool's ops of the main session alone, with a sub-agent's refusal: pause and continue
 * (#159), restart, a removed issue started again (#296). */
const MAIN_ONLY_OPS = new Map([
  ["pause", PAUSE_SUB_REFUSED],
  ["continue", PAUSE_SUB_REFUSED],
  ["restart", RESTART_SUB_REFUSED],
]);

/** The caller rules by tool: the design, fact-check, publish and review-comments tools' decisions, and a sub-agent's
 * pause or continue refused. Null when the call goes on through the permission path.
 * @param {string} toolName @param {Caller} caller @param {Record<string, unknown>} input */
function callerGate(toolName, caller, input) {
  if (toolName === DESIGN_TOOL) return designDecision(caller, input);
  if (toolName === RESEARCH_CHECK_TOOL) return researchCheckDecision(caller, input);
  if (toolName === PUBLISH_TOOL) return publishDecision(caller, input);
  // The review-comments tool (#165): the publish tool's shape, main session with no card.
  if (toolName === PR_COMMENTS_TOOL)
    return caller.sub
      ? deny(PR_COMMENTS_SUB_REFUSED)
      : { behavior: /** @type {const} */ ("allow"), updatedInput: input };
  if (toolName === REJECT_FINDING_TOOL) return rejectDecision(caller, input);
  // The pass asks its own card in its handler: the main session goes on with no card here.
  if (toolName === PASS_TOOL)
    return caller.sub
      ? deny(PASS_SUB_REFUSED)
      : { behavior: /** @type {const} */ ("allow"), updatedInput: input };
  const mainOnly = toolName === TASK_TOOL && caller.sub ? MAIN_ONLY_OPS.get(String(input.op)) : undefined; // prettier-ignore
  return mainOnly ? deny(mainOnly) : null;
}

/** A sub-agent's edit of a file in the main checkout of a project built in worktrees: the deny
 * result, else null (ui/lib/main-checkout-edit.js). @param {string} toolName @param {unknown} input
 * @param {Caller} caller @param {string | null | undefined} chat the chat's SDK id (#334) */
function mainCheckoutGate(toolName, input, caller, chat) {
  if (!caller.sub || !input || typeof input !== "object") return null;
  const { file_path, notebook_path } = /** @type {{ file_path?: unknown, notebook_path?: unknown }} */ (input); // prettier-ignore
  const msg = mainCheckoutEditDeny({
    toolName,
    filePath: file_path ?? notebook_path,
    projectDir: PROJECT_DIR,
    isSubagent: true,
    session: chat,
  });
  return msg ? deny(msg) : null;
}

/** The external dispatches a pause refuses like a new agent (#168 F9): each starts a Kimi, Hermes
 * or Codex run. A run already started goes on to its end; the tasks tool (the owner's continue),
 * ask and form stay allowed. */
export const PAUSED_EXTERNAL_TOOLS = new Set([
  KIMI_TOOL,
  HERMES_TOOL,
  `${HERMES_TOOL}_feedback`,
  CODEX_TOOL,
]);

/** A new agent under the owner's pause (#159 row 10): refused for the main session and for a
 * sub-agent alike, before any allow (policy `all`, autonomous) and with no card. Else null.
 * @param {string} toolName @param {() => { since: string } | null} pausedNow */
function pauseGate(toolName, pausedNow) {
  if (!SPAWN_TOOLS.has(toolName) && !PAUSED_EXTERNAL_TOOLS.has(toolName)) return null;
  const pause = pausedNow();
  return pause ? deny(features().tasks.pauseRefusal("A new agent", pause.since)) : null;
}

/** The flow's own actions (#158, owner decision: they ask nothing): the main session's dispatch of
 * an agent of the installed roster, the Codex and Hermes tools, and the main session's Hermes
 * feedback, which settles the research file (#225). Asked only after every refusal has had its
 * say (a pause still refuses). A sub-agent's nested dispatch is not one.
 * @param {string} toolName @param {Caller} caller @param {Record<string, unknown>} input */
function flowAction(toolName, caller, input) {
  if (toolName === CODEX_TOOL || toolName === HERMES_TOOL) return true;
  if (toolName === `${HERMES_TOOL}_feedback`) return !caller.sub;
  return SPAWN_TOOLS.has(toolName) && !caller.sub && rosterAgent(input?.subagent_type);
}

/** The allows with no card that come after every refusal: the form tool, and a flow action
 * (logged as policy "flow"). Null for every other call.
 * @param {string} toolName @param {Caller} caller @param {Record<string, unknown>} input
 * @param {(dir: string, obj: OutMsg) => void} log */
function plainAllow(toolName, caller, input, log) {
  const flow = flowAction(toolName, caller, input);
  if (toolName !== FORM_TOOL && !flow) return null;
  if (flow) log("auto", { type: "permission", toolName, policy: "flow" });
  return { behavior: /** @type {const} */ ("allow"), updatedInput: input };
}

/** Any agent's edit of a library record (#76): the deny result, else null (ui/lib/library-paths.js).
 * @param {string} toolName @param {unknown} input */
function libraryRecordGate(toolName, input) {
  if (!input || typeof input !== "object") return null;
  const { file_path, notebook_path } = /** @type {{ file_path?: unknown, notebook_path?: unknown }} */ (input); // prettier-ignore
  const msg = libraryRecordDeny({ toolName, filePath: file_path ?? notebook_path, root: PROJECT_DIR }); // prettier-ignore
  return msg ? deny(msg) : null;
}

/** The refusals that come before every allow: a sub-agent's edit of the main checkout, any agent's
 * edit of a library record, then a new agent under the pause.
 * @param {string} toolName @param {unknown} input @param {Caller} caller
 * @param {() => { since: string } | null} pausedNow @param {string | null | undefined} chat the chat's SDK id */
const earlyGate = (toolName, input, caller, pausedNow, chat) =>
  mainCheckoutGate(toolName, input, caller, chat) ??
  libraryRecordGate(toolName, input) ??
  pauseGate(toolName, pausedNow);

/**
 * `chatId`: the chat's SDK id, for a file of the repo's own folder (#334, own-folder-gate.js).
 * @param {{ session: SessionState, sessionAllowed: Set<string>, waitFor: WaitFor, log: (dir: string, obj: OutMsg) => void, agentByTool: Map<string, string>, callers: CallerQueue, pausedNow?: () => { since: string } | null, chatId?: () => string | null | undefined }} deps
 * @returns {import("@anthropic-ai/claude-agent-sdk").CanUseTool}
 */
export function makeCanUseTool({
  session,
  sessionAllowed,
  waitFor,
  log,
  agentByTool,
  callers,
  pausedNow = () => features().tasks.readPause(PROJECT_DIR),
  chatId = () => null,
}) {
  /** Hands an allowed labelled call's agent to its handler (under the call's tool_use id), then
   * returns the decision.
   * @template {{ behavior: string }} D @param {string} toolName
   * @param {{ agent: string, toolUseID: string }} call @param {D} decision */
  const handOff = (toolName, { agent, toolUseID }, decision) => {
    if (decision.behavior === "allow" && LABELLED_TOOLS.has(toolName))
      callers.push(toolName, agent, toolUseID);
    return decision;
  };
  /** A file of the repo's own folder (#334): open by the owner's order, or a setup card. Then the
   * deterministic pre-gates that short-circuit BEFORE the permission policy: immutable-docs dedup
   * + the screenshot/render-frame read gate (both token-heavy; godot-verify "never read a frame").
   * @param {string} toolName @param {Record<string, unknown>} input @param {string} agent */
  const preGates = async (toolName, input, agent) =>
    (await ownFolderGate({ projectDir: PROJECT_DIR, session: chatId(), toolName, input, agent, autonomous: session.autonomousActive, waitFor, log })) ?? // prettier-ignore
    preToolGate({ session, waitFor, log, toolName, input, agent });
  return async (toolName, input, opts) => {
    // Which agent raised this call (main loop or a sub-agent), so the UI can
    // label concurrent approvals. opts.toolUseID is set by the SDK.
    const caller = callerOf(agentByTool, opts);
    const { agent } = caller;
    // A sub-agent's edit of the main checkout of a project built in worktrees (#125): denied before
    // every allow below (pre-gates, autonomous, policy `all`). The session's cwd is the main checkout.
    // Then any agent's edit of a library record (#76), and a new agent under the owner's pause.
    const early = earlyGate(toolName, input, caller, pausedNow, chatId());
    if (early) return early;
    const pre = await preGates(toolName, input, agent);
    if (pre) return pre;
    if (toolName === "AskUserQuestion") return handleAskQuestion(input);
    const gated = callerGate(toolName, caller, input);
    const call = { agent: caller.label, toolUseID: opts.toolUseID };
    if (gated) return handOff(toolName, call, gated);
    // The form tool (its handler does the waiting; it gets this call's agent, keyed by its
    // tool_use id), and the flow's own actions.
    const allowed = plainAllow(toolName, caller, input, log);
    if (allowed) return handOff(toolName, call, allowed);
    // UI-control tools (tasks/ask/promote/asset/autonomous): auto-allow, never pause. `_by` is the
    // caller's label, so a sub-agent the tracker never saw is not stamped "main" (#216).
    const uiAllow = uiControlAllow(toolName, input, caller.label);
    if (uiAllow) return uiAllow;
    if (session.autonomousActive) {
      // hive self-drives — auto-allow all tools
      log("auto", { type: "permission", toolName, policy: "autonomous" });
      return { behavior: "allow", updatedInput: input };
    }
    if (
      session.policy === "all" ||
      (session.policy === "edits" && EDIT_TOOLS.has(toolName)) ||
      sessionAllowed.has(toolName)
    ) {
      log("auto", { type: "permission", toolName, policy: session.policy });
      return { behavior: "allow", updatedInput: input };
    }
    const card = { toolName, input, agent, buttons: ALWAYS_BUTTONS };
    const reply = await waitFor("permission", card);
    // Other (#288): his words are a no, never a yes, and nothing is remembered.
    const words = ownerWords(reply);
    const allow = reply.allow && !words;
    if (allow && reply.always) sessionAllowed.add(toolName);
    return cardDecision(allow, toolName, input, pausedNow, words);
  };
}

/** The decision after a permission card: a pause that came while the card waited refuses the new
 * agent all the same (#168). @param {boolean | undefined} allow @param {string} toolName
 * @param {Record<string, unknown>} input @param {() => { since: string } | null} pausedNow
 * @param {string} words the owner's Other words (#288), "" when none */
function cardDecision(allow, toolName, input, pausedNow, words) {
  if (!allow)
    return {
      behavior: /** @type {const} */ ("deny"),
      message: withOwnerWords("Denied from the web UI", words),
    };
  return (
    pauseGate(toolName, pausedNow) ?? {
      behavior: /** @type {const} */ ("allow"),
      updatedInput: input,
    }
  );
}
