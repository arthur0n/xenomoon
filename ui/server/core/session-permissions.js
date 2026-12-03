// The session's permission layer, extracted from session.js (line cap): the canUseTool
// approver plus the inline-ask gates. Pure functions over explicit dependencies — the
// per-connection mutable state (session, sessionAllowed, pending) stays in session.js.
import { uiControlAllow, preToolGate } from "./ui-control.js";
import { findOpenQuestion } from "../features/tasks/tasks-store.js";
import { CODEX_TOOL, DESIGN_TOOL, EDIT_TOOLS, FORM_TOOL } from "./config.js";
import { ancestryOf } from "./session-stream-tracker.js";

/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("../../lib/types.js").WaitFor} WaitFor */
/** @typedef {import("./session.js").SessionState} SessionState */

/** One-channel guard for inline asks: if any question in an `AskUserQuestion` call
 * matches an already-open board question (filed via `mcp__ui__ask`), return a deny
 * result pointing at it; else null. Stops a second, divergent record (t224/t140).
 * @param {unknown} input @returns {{ behavior: "deny", message: string } | null} */
function denyIfQuestionOpen(input) {
  if (!input || typeof input !== "object") return null;
  const raw = /** @type {{ questions?: unknown }} */ (input).questions;
  const questions = /** @type {Array<{ question?: unknown }>} */ (Array.isArray(raw) ? raw : []);
  for (const q of questions) {
    const text = q && typeof q.question === "string" ? q.question : "";
    const open = text ? findOpenQuestion(text) : undefined;
    if (open) {
      return {
        behavior: /** @type {const} */ ("deny"),
        message:
          `A question on this decision is already open on the board (${open.id}: "${open.title}"). ` +
          "Don't ask inline — its answer will arrive as a turn. Wait for it, or act on your best judgment.",
      };
    }
  }
  return null;
}

/** Handle an inline `AskUserQuestion`: deny it when the decision is already open on
 * the board (one-channel guard), otherwise pause for the user's pick. Extracted so
 * makeCanUseTool's arrow stays under the complexity cap. @param {unknown} input
 * @param {string} agent @param {WaitFor} waitFor */
async function handleAskQuestion(input, agent, waitFor) {
  const denied = denyIfQuestionOpen(input);
  if (denied) return denied;
  const answers = await waitFor("ask", { input, agent });
  const base = /** @type {Record<string, unknown>} */ (input);
  return { behavior: /** @type {const} */ ("allow"), updatedInput: { ...base, ...answers } };
}

/** @typedef {{ push: (toolName: string, agent: string, toolUseId: string) => void, take: (toolName: string, extra?: unknown) => string, pending: (toolName: string) => string[] }} CallerQueue */

/** The tools whose handler needs the label of the agent that called it (the screen shows it). */
const LABELLED_TOOLS = new Set([FORM_TOOL, DESIGN_TOOL]);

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

/** The agent that writes the Design, the one sub-agent allowed to call the design tool. */
export const DESIGN_AGENT = "senior-analyst";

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

/** The Design tool's decision: the main session, every op; the foreground Design agent, ops
 * `design` and `findings` only (the main session publishes); every other caller refused. A Design
 * agent whose start the tracker cannot place is refused too (fails closed).
 * @param {Caller} caller @param {Record<string, unknown>} input */
function designDecision({ agent, sub, background, unknown }, input) {
  const allow = { behavior: /** @type {const} */ ("allow"), updatedInput: input };
  if (!sub) return allow;
  if (agent !== DESIGN_AGENT)
    return deny(
      `The design tool is called by the main session or the foreground ${DESIGN_AGENT} only ` +
        `(this call: ${agent === "main" ? "an untracked background worker" : agent}). Do not ` +
        "call it: return your work to the agent that called you.",
    );
  if (background)
    return deny(
      `The Design step runs in the foreground: a ${DESIGN_AGENT} started in the background ` +
        "may not call the design tool. Return your work to the caller; the Design step is run " +
        "again in the foreground.",
    );
  if (unknown)
    return deny(
      `This ${DESIGN_AGENT} cannot be shown to have been started in the foreground, so it may ` +
        "not call the design tool. The Design step must be started in the foreground by the " +
        "main session: return your work to the caller.",
    );
  if (input.op === "design" || input.op === "findings") return allow;
  return deny(
    `${DESIGN_AGENT} shows the design and findings screens only; the main session publishes. ` +
      "Return the approved Design to the main session for op publish.",
  );
}

/** A sub-agent's design attack must name its issue: without it the run saves nothing. Null when
 * the call may go on. @param {Record<string, unknown>} input */
function codexIssueGuard(input) {
  const { design, issue } = input;
  const has = (/** @type {unknown} */ v) => v != null && (typeof v !== "string" || v.trim() !== "");
  if (!has(design) || has(issue)) return null;
  return deny(
    "A design attack from a sub-agent must pass the issue number: call mcp__ui__codex again " +
      "with issue set to the issue whose Design this is, so the findings are saved on it. " +
      "Nothing was run.",
  );
}

/** The caller rules by tool: the design tool's decision, and the sub-agent design-attack guard on
 * the Codex tool. Null when the call goes on through the permission path.
 * @param {string} toolName @param {Caller} caller @param {Record<string, unknown>} input */
function callerGate(toolName, caller, input) {
  if (toolName === DESIGN_TOOL) return designDecision(caller, input);
  if (toolName === CODEX_TOOL && caller.sub) return codexIssueGuard(input);
  return null;
}

/**
 * @param {{ session: SessionState, sessionAllowed: Set<string>, waitFor: WaitFor, log: (dir: string, obj: OutMsg) => void, agentByTool: Map<string, string>, callers: CallerQueue }} deps
 * @returns {import("@anthropic-ai/claude-agent-sdk").CanUseTool}
 */
export function makeCanUseTool({ session, sessionAllowed, waitFor, log, agentByTool, callers }) {
  /** Hands an allowed labelled call's agent to its handler (under the call's tool_use id), then
   * returns the decision.
   * @template {{ behavior: string }} D @param {string} toolName
   * @param {{ agent: string, toolUseID: string }} call @param {D} decision */
  const handOff = (toolName, { agent, toolUseID }, decision) => {
    if (decision.behavior === "allow" && LABELLED_TOOLS.has(toolName))
      callers.push(toolName, agent, toolUseID);
    return decision;
  };
  return async (toolName, input, opts) => {
    // Which agent raised this call (main loop or a sub-agent), so the UI can
    // label concurrent approvals. opts.toolUseID is set by the SDK.
    const caller = callerOf(agentByTool, opts);
    const { agent } = caller;
    // Deterministic pre-gates that short-circuit BEFORE the permission policy: immutable-docs dedup
    // + the screenshot/render-frame read gate (both token-heavy; godot-verify "never read a frame").
    const pre = await preToolGate({ session, waitFor, log, toolName, input, agent });
    if (pre) return pre;
    if (toolName === "AskUserQuestion") return handleAskQuestion(input, agent, waitFor);
    const gated = callerGate(toolName, caller, input);
    const call = { agent: caller.label, toolUseID: opts.toolUseID };
    if (gated) return handOff(toolName, call, gated);
    if (toolName === FORM_TOOL) {
      // The tool handler does the waiting; hand it this call's agent, keyed by its tool_use id.
      return handOff(toolName, call, {
        behavior: /** @type {const} */ ("allow"),
        updatedInput: input,
      });
    }
    // UI-control tools (tasks/ask/promote/asset/autonomous): auto-allow, never pause.
    const uiAllow = uiControlAllow(toolName, input, agent);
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
    const { allow, always } = await waitFor("permission", { toolName, input, agent });
    if (allow && always) sessionAllowed.add(toolName);
    return allow
      ? { behavior: "allow", updatedInput: input }
      : { behavior: "deny", message: "Denied from the web UI" };
  };
}
