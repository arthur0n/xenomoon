// Who may call the publish tool (#159 plan row 7): the main session with no approval card; every
// sub-agent, foreground or background, also under policy "all" or autonomous mode, is refused with
// one plain line and no card. The approver is called directly with fakes; background state comes
// from the real stream tracker fed fake SDK messages.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-sessperm-publish-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { makeCallerQueue, makeCanUseTool, PUBLISH_TOOL, PR_COMMENTS_TOOL } = await import("./session-permissions.js"); // prettier-ignore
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
  trackMessage(msg("pub-fg-spawn", null), d);
  trackMessage(msg("pub-fg-call", "pub-fg-spawn"), d);
  trackMessage(msg("pub-bg-spawn", null, { run_in_background: true }), d);
  trackMessage(msg("pub-bg-call", "pub-bg-spawn"), d);
}

const REFUSED = "Only the orchestrator publishes. Report back; the orchestrator calls the publish tool."; // prettier-ignore

/** The approver's decision for one publish call, and the cards it opened.
 * @param {{ agent?: string, toolUseID?: string, agentID?: string, policy?: string, autonomous?: boolean, tool?: string }} c */
async function decide(c) {
  /** @type {string[]} */ const waited = [];
  const toolUseID = c.toolUseID ?? "pub-main";
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: c.policy ?? "ask", autonomousActive: !!c.autonomous }),
    sessionAllowed: new Set(),
    waitFor: /** @type {any} */ (
      async (/** @type {string} */ kind) => {
        waited.push(kind);
        return { allow: true };
      }
    ),
    log: () => undefined,
    agentByTool: new Map(c.agent ? [[toolUseID, c.agent]] : []),
    callers: makeCallerQueue(),
  });
  const input = { issue: 159 };
  const r = /** @type {{ behavior: string, message?: string, updatedInput?: unknown }} */ (
    await canUse(c.tool ?? PUBLISH_TOOL, input, {
      toolUseID,
      requestId: "r1",
      signal: new AbortController().signal,
      agentID: c.agentID,
    })
  );
  return { r, waited };
}

void test("PUBLISH_TOOL is mcp__ui__publish", () => {
  assert.equal(PUBLISH_TOOL, "mcp__ui__publish");
});

void test("the main session publishes with no approval card", async () => {
  const { r, waited } = await decide({});
  assert.deepEqual(r, { behavior: "allow", updatedInput: { issue: 159 } });
  assert.deepEqual(waited, [], "no card is shown");
});

void test("a sub-agent, foreground, background or untracked, is refused with one plain line and no card", async () => {
  const callers = [
    { agent: "xenomoon:qa", toolUseID: "pub-fg-call" },
    { agent: "xenomoon:qa", toolUseID: "pub-bg-call" },
    { toolUseID: "pub-untracked", agentID: "a-1" },
    { agent: "xenomoon:qa", toolUseID: "pub-fg-call", policy: "all" },
    { agent: "xenomoon:qa", toolUseID: "pub-bg-call", autonomous: true },
  ];
  for (const c of callers) {
    const { r, waited } = await decide(c);
    assert.deepEqual(r, { behavior: "deny", message: REFUSED }, JSON.stringify(c));
    assert.deepEqual(waited, [], `no card: ${JSON.stringify(c)}`);
  }
});

// The review-comments tool (#165) has the publish tool's shape.
const PR_REFUSED = "Only the orchestrator runs the review-comments tool. Report back; the orchestrator calls it."; // prettier-ignore

void test("the review-comments tool: the main session runs it with no approval card", async () => {
  assert.equal(PR_COMMENTS_TOOL, "mcp__ui__pr_comments");
  const { r, waited } = await decide({ tool: PR_COMMENTS_TOOL });
  assert.deepEqual(r, { behavior: "allow", updatedInput: { issue: 159 } });
  assert.deepEqual(waited, [], "no card is shown");
});

void test("the review-comments tool: a sub-agent is refused with one plain line and no card", async () => {
  for (const c of [
    { agent: "xenomoon:qa", toolUseID: "pub-fg-call" },
    { agent: "xenomoon:qa", toolUseID: "pub-bg-call", policy: "all" },
  ]) {
    // prettier-ignore
    const { r, waited } = await decide({ ...c, tool: PR_COMMENTS_TOOL });
    assert.deepEqual(r, { behavior: "deny", message: PR_REFUSED }, JSON.stringify(c));
    assert.deepEqual(waited, [], `no card: ${JSON.stringify(c)}`);
  }
});
