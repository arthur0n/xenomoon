// Who may call the reject tool (#162): only the senior-analyst started in the foreground, the same
// foreground rank as the design tool; a background senior-analyst, or one whose start the tracker
// cannot place, is refused before its label reaches the handler. The approver is called directly
// with fakes; background state comes from the real stream tracker fed fake SDK messages.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-sessperm-reject-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { makeCallerQueue, makeCanUseTool, REJECT_FINDING_TOOL } = await import("./session-permissions.js"); // prettier-ignore
const { trackMessage } = await import("./session-stream-tracker.js");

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
  trackMessage(msg("rej-fg-spawn", null), d);
  trackMessage(msg("rej-fg-call", "rej-fg-spawn"), d);
  trackMessage(msg("rej-bg-spawn", null, { run_in_background: true }), d);
  trackMessage(msg("rej-bg-call", "rej-bg-spawn"), d);
}

/** The approver's decision for one reject call by the senior-analyst on tool use `toolUseID`, and
 * the label the handler would get. @param {string} toolUseID */
async function decide(toolUseID) {
  const callers = makeCallerQueue();
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: "all" }),
    sessionAllowed: new Set(),
    waitFor: /** @type {any} */ (async () => ({ allow: true })),
    log: () => undefined,
    agentByTool: new Map([[toolUseID, "xenomoon:senior-analyst"]]),
    callers,
    pausedNow: () => null,
  });
  const input = { issue: 162, id: "F1" };
  const r = /** @type {{ behavior: string, message?: string }} */ (
    await canUse(REJECT_FINDING_TOOL, input, /** @type {any} */ ({ toolUseID, signal: new AbortController().signal })) // prettier-ignore
  );
  const label = callers.take(REJECT_FINDING_TOOL, { _meta: { "claudecode/toolUseId": toolUseID } }); // prettier-ignore
  return { r, label };
}

void test("the senior-analyst started in the foreground may reject; its label reaches the handler", async () => {
  const { r, label } = await decide("rej-fg-call");
  assert.equal(r.behavior, "allow");
  assert.equal(label, "xenomoon:senior-analyst");
});

void test("a background senior-analyst, or one whose start is unknown, is refused and no label reaches the handler", async () => {
  for (const id of ["rej-bg-call", "rej-untracked-call"]) {
    const { r, label } = await decide(id);
    assert.equal(r.behavior, "deny", id);
    assert.match(r.message ?? "", /Only the senior-analyst, started in the foreground/, id);
    assert.notEqual(label, "xenomoon:senior-analyst", id);
  }
});
