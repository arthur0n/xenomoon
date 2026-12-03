// The stream tracker records, per tool call, whether the agent that raised it was started in the
// background (#111, plan row 1a): its assistant message's parent_tool_use_id is a
// run_in_background Agent call, or a call of a background agent. Fake SDK messages, no session.
// GAME_DIR is a temp dir (the tracker imports the tasks store).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-tracker-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { trackMessage, isBackgroundTool, ancestryOf } = await import("./session-stream-tracker.js");

/** An assistant message carrying one tool_use.
 * @param {string} id @param {string | null} parent @param {string} [agent]
 * @param {Record<string, unknown>} [input] */
const toolUse = (id, parent, agent, input = {}) =>
  /** @type {import("@anthropic-ai/claude-agent-sdk").SDKMessage} */ (
    /** @type {unknown} */ ({
      type: "assistant",
      parent_tool_use_id: parent,
      subagent_type: agent,
      message: { content: [{ type: "tool_use", id, name: "Bash", input }] },
    })
  );

function deps() {
  return {
    agentByTool: new Map(),
    bgSpawns: new Set(),
    bgBoard: new Map(),
    runningByTask: new Map(),
    send: () => undefined,
  };
}

void test("tracker: a call is background only when its agent was started in the background", () => {
  const d = deps();
  trackMessage(toolUse("t-bg-spawn", null, undefined, { run_in_background: true }), d);
  trackMessage(toolUse("t-fg-spawn", null), d);
  trackMessage(toolUse("t-bg-call", "t-bg-spawn", "senior-analyst"), d);
  trackMessage(toolUse("t-fg-call", "t-fg-spawn", "senior-analyst"), d);
  trackMessage(toolUse("t-nested", "t-bg-call", "developer"), d);
  assert.equal(isBackgroundTool("t-bg-call"), true);
  assert.equal(isBackgroundTool("t-nested"), true, "a spawn by a background agent is background");
  assert.equal(isBackgroundTool("t-fg-call"), false);
  assert.equal(isBackgroundTool("t-bg-spawn"), false, "the main session's own call is not");
  assert.equal(d.agentByTool.get("t-bg-call"), "senior-analyst");
});

// Codex re-check finding 3: no parent is the main session only when no sub-agent type is named.
void test("tracker: a null parent is foreground for the main session, unknown for a named sub-agent", () => {
  const d = deps();
  trackMessage(toolUse("np-main", null), d);
  trackMessage(toolUse("np-sub", null, "senior-analyst"), d);
  assert.deepEqual([ancestryOf("np-main"), ancestryOf("np-sub")], ["fg", "unknown"]);
});

void test("tracker: the background record keeps the 500-entry bound, oldest out first", () => {
  const d = deps();
  trackMessage(toolUse("cap-spawn", null, undefined, { run_in_background: true }), d);
  for (let i = 0; i <= 500; i++) trackMessage(toolUse(`cap-${i}`, "cap-spawn", "developer"), d);
  assert.equal(isBackgroundTool("cap-0"), false, "the oldest entry is evicted");
  assert.equal(isBackgroundTool("cap-500"), true);
});
