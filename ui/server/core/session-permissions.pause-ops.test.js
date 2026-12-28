// #159 fix round 1, F2: only the main session calls the tasks tool's ops pause and continue. A
// sub-agent (foreground, background, untracked) is refused by the approver and, since the sub-agent
// grant hook would skip the approver, by that hook too, with the same plain line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { testTempDir } from "../../lib/test-temp-dir.js";

const project = testTempDir("xm-sessperm-pauseops-");
process.env.GAME_DIR = project;

const { makeCallerQueue, makeCanUseTool, PAUSE_SUB_REFUSED } = await import("./session-permissions.js"); // prettier-ignore
const { trackMessage } = await import("./session-stream-tracker.js");
const HOOK = fileURLToPath(new URL("../../../plugin/hooks/allow-subagent-ui-control.sh", import.meta.url)); // prettier-ignore

/** @param {string} id @param {string | null} parent @param {Record<string, unknown>} [input] */
const msg = (id, parent, input = {}) =>
  /** @type {import("@anthropic-ai/claude-agent-sdk").SDKMessage} */ (
    /** @type {unknown} */ ({
      type: "assistant",
      parent_tool_use_id: parent,
      message: { content: [{ type: "tool_use", id, name: "Agent", input }] },
    })
  );
{
  const d = { agentByTool: new Map(), bgSpawns: new Set(), bgBoard: new Map(), runningByTask: new Map(), send: () => undefined }; // prettier-ignore
  trackMessage(msg("po-fg-spawn", null), d);
  trackMessage(msg("po-fg-call", "po-fg-spawn"), d);
  trackMessage(msg("po-bg-spawn", null, { run_in_background: true }), d);
  trackMessage(msg("po-bg-call", "po-bg-spawn"), d);
}

/** The approver's decision for one tasks-tool call.
 * @param {string} op @param {{ agent?: string, toolUseID?: string, agentID?: string, policy?: string, autonomous?: boolean }} c */
async function decide(op, c) {
  const toolUseID = c.toolUseID ?? "po-main";
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: c.policy ?? "ask", autonomousActive: !!c.autonomous }),
    sessionAllowed: new Set(),
    waitFor: /** @type {any} */ (async () => ({ allow: true })),
    log: () => undefined,
    agentByTool: new Map(c.agent ? [[toolUseID, c.agent]] : []),
    callers: makeCallerQueue(),
    pausedNow: () => null,
  });
  const opts = { toolUseID, requestId: "r1", signal: new AbortController().signal, agentID: c.agentID }; // prettier-ignore
  return /** @type {{ behavior: string, message?: string }} */ (
    await canUse("mcp__ui__tasks", { op }, opts)
  );
}

const TEXT = "Only the orchestrator pauses or continues, on the owner's word. Report back.";

void test("a sub-agent, foreground, background or untracked, is refused pause and continue", async () => {
  assert.equal(PAUSE_SUB_REFUSED, TEXT);
  const callers = [
    { agent: "xenomoon:qa", toolUseID: "po-fg-call" },
    { agent: "xenomoon:qa", toolUseID: "po-bg-call", policy: "all" },
    { toolUseID: "po-untracked", agentID: "a-1", autonomous: true },
  ];
  for (const op of ["pause", "continue"])
    for (const c of callers)
      assert.deepEqual(await decide(op, c), { behavior: "deny", message: TEXT }, `${op} ${JSON.stringify(c)}`); // prettier-ignore
});

void test("the main session pauses and continues; a sub-agent's other ops are not refused", async () => {
  for (const op of ["pause", "continue"]) assert.equal((await decide(op, {})).behavior, "allow");
  const sub = await decide("add", { agent: "xenomoon:qa", toolUseID: "po-fg-call" });
  assert.equal(sub.behavior, "allow");
});

void test("#216: _by is the caller's label: an untracked sub-agent is never stamped main", async () => {
  /** @param {object} d */
  const by = (d) => /** @type {{ updatedInput?: Record<string, unknown> }} */ (d).updatedInput?._by;
  assert.equal(by(await decide("add", { toolUseID: "po-lost", agentID: "a-1" })), "unknown");
  assert.equal(by(await decide("add", {})), "main");
  assert.equal(by(await decide("add", { agent: "xenomoon:qa", toolUseID: "po-fg-call" })), "xenomoon:qa"); // prettier-ignore
});

/** @typedef {{ hookEventName: string, permissionDecision: string, permissionDecisionReason: string,
 *   updatedInput?: Record<string, unknown> }} HookOut */
/** The grant hook's stdout for one payload, parsed ("" → null). @param {Record<string, unknown>} p
 * @returns {HookOut | null} */
const hook = (p) => {
  const r = spawnSync("bash", [HOOK], { input: JSON.stringify(p), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  /** @type {unknown} */
  const parsed = JSON.parse(r.stdout);
  return /** @type {{ hookSpecificOutput: HookOut }} */ (parsed).hookSpecificOutput;
};

void test("the sub-agent grant hook refuses pause and continue with the same text, grants the rest", () => {
  for (const op of ["pause", "continue"])
    assert.deepEqual(hook({ tool_name: "mcp__ui__tasks", agent_id: "a1", tool_input: { op } }), {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: TEXT,
    });
  const add = hook({ tool_name: "mcp__ui__tasks", agent_id: "a1", tool_input: { op: "add" } });
  assert.equal(add?.permissionDecision, "allow");
  const ask = hook({ tool_name: "mcp__ui__ask", agent_id: "a1", tool_input: { op: "pause" } });
  assert.equal(ask?.permissionDecision, "allow");
  assert.equal(hook({ tool_name: "mcp__ui__tasks", tool_input: { op: "pause" } }), null);
});

void test("#296: op restart is the main session's: a sub-agent is refused by the approver and the hook", async () => {
  const RESTART = "Only the orchestrator starts a removed issue again, on the owner's word. Report back."; // prettier-ignore
  for (const c of [{ agent: "xenomoon:qa", toolUseID: "po-fg-call" }, { agent: "xenomoon:qa", toolUseID: "po-bg-call", policy: "all" }, { toolUseID: "po-untracked", agentID: "a-1", autonomous: true }]) // prettier-ignore
    assert.deepEqual(await decide("restart", c), { behavior: "deny", message: RESTART }, JSON.stringify(c)); // prettier-ignore
  assert.equal((await decide("restart", {})).behavior, "allow");
  assert.deepEqual(
    hook({ tool_name: "mcp__ui__tasks", agent_id: "a1", tool_input: { op: "restart", issue: 84 } }),
    {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: RESTART,
    },
  );
});

// The question that agent then asks is refused: question-gate.test.js (#216, agent "background").
void test("#216: a sub-agent that sends _by main gets _by background from the grant hook", () => {
  const input = { question: "Debrief?", _by: "main" };
  const out = hook({ tool_name: "mcp__ui__ask", agent_id: "a1", tool_input: input });
  assert.equal(out?.permissionDecision, "allow");
  assert.deepEqual(out?.updatedInput, { question: "Debrief?", _by: "background" });
  const bare = hook({ tool_name: "mcp__ui__tasks", agent_id: "a1", tool_input: { op: "add" } });
  assert.deepEqual(bare?.updatedInput, { op: "add", _by: "background", _agentId: "a1" });
});

void test("#262: the grant hook sends the helper's own id as _agentId, for the tasks tool only", () => {
  const forged = { op: "complete_open", _agentId: "a2" };
  const tasks = hook({ tool_name: "mcp__ui__tasks", agent_id: "a1", tool_input: forged });
  assert.deepEqual(tasks?.updatedInput, { op: "complete_open", _by: "background", _agentId: "a1" }); // prettier-ignore
  const ask = hook({ tool_name: "mcp__ui__ask", agent_id: "a1", tool_input: { question: "Q?" } });
  assert.deepEqual(ask?.updatedInput, { question: "Q?", _by: "background" });
});

void test("#262: the approver drops an _agentId the caller sent; the main agent never carries one", async () => {
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: "ask", autonomousActive: false }),
    sessionAllowed: new Set(),
    waitFor: /** @type {any} */ (async () => ({ allow: true })),
    log: () => undefined,
    agentByTool: new Map(),
    callers: makeCallerQueue(),
    pausedNow: () => null,
  });
  const opts = { toolUseID: "po-main-id", requestId: "r1", signal: new AbortController().signal };
  const d = await canUse("mcp__ui__tasks", { op: "complete_open", _agentId: "a2" }, opts);
  assert.deepEqual(/** @type {{ updatedInput?: unknown }} */ (d).updatedInput, { op: "complete_open", _by: "main" }); // prettier-ignore
});
