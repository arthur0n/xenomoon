// Who may call the design tool's op "drop" (#123 plan row R6b): the product-owner and the
// senior-analyst, bare or namespaced, started in the foreground or the background (the orchestrator
// starts both at once); the product-owner calls no other op; any other sub-agent's drop is refused.
// A refusal is observable as a deny with no prompt (waited stays empty). The approver is called
// directly with fakes; background state comes from the real stream tracker fed fake SDK messages.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-sessperm-drop-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { makeCallerQueue, makeCanUseTool } = await import("./session-permissions.js");
const { trackMessage } = await import("./session-stream-tracker.js");
const { DESIGN_TOOL } = await import("./config.js");

/** @param {string} id @param {string | null} parent @param {Record<string, unknown>} [input] */
const msg = (id, parent, input = {}) =>
  /** @type {import("@anthropic-ai/claude-agent-sdk").SDKMessage} */ (
    /** @type {unknown} */ ({
      type: "assistant",
      parent_tool_use_id: parent,
      message: { content: [{ type: "tool_use", id, name: "Agent", input }] },
    })
  );
const trackDeps = () => ({
  agentByTool: new Map(),
  bgSpawns: new Set(),
  bgBoard: new Map(),
  runningByTask: new Map(),
  send: () => undefined,
});

// "fg-call" is a call of an agent started in the foreground, "bg-call" one started in the background.
{
  const d = trackDeps();
  trackMessage(msg("fg-spawn", null), d);
  trackMessage(msg("fg-call", "fg-spawn"), d);
  trackMessage(msg("bg-spawn", null, { run_in_background: true }), d);
  trackMessage(msg("bg-call", "bg-spawn"), d);
}

/** The approver's decision for one design-tool call of `agent` ("main": no label).
 * @param {string} agent @param {string} op @param {string} [toolUseID] @param {string} [agentID] */
async function decide(agent, op, toolUseID = "fg-call", agentID) {
  /** @type {unknown[]} */
  const waited = [];
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: "ask", autonomousActive: false }),
    sessionAllowed: new Set(),
    waitFor: /** @type {any} */ (
      async (/** @type {string} */ kind) => {
        waited.push(kind);
        return {};
      }
    ),
    log: () => undefined,
    agentByTool: new Map(agent === "main" ? [] : [[toolUseID, agent]]),
    callers: makeCallerQueue(),
  });
  const r = /** @type {{ behavior: string, message?: string }} */ (
    await canUse(
      DESIGN_TOOL,
      { op, issue: 123 },
      { toolUseID, requestId: "r1", signal: new AbortController().signal, agentID },
    )
  );
  assert.deepEqual(waited, [], "no prompt is shown");
  return r;
}

void test("drop: the product-owner and the senior-analyst, bare or namespaced, are allowed in the foreground", async () => {
  for (const agent of [
    "product-owner",
    "xenomoon:product-owner",
    "senior-analyst",
    "xenomoon:senior-analyst",
  ])
    assert.equal((await decide(agent, "drop")).behavior, "allow", agent);
});

void test("drop: the product-owner and the senior-analyst started in the background are allowed", async () => {
  for (const agent of ["product-owner", "xenomoon:senior-analyst"])
    assert.equal((await decide(agent, "drop", "bg-call")).behavior, "allow", agent);
});

void test("drop: a call whose start the tracker cannot place is allowed for the two droppers", async () => {
  assert.equal((await decide("product-owner", "drop", "never-tracked")).behavior, "allow");
});

void test("drop: another agent, another namespace or an untracked worker is refused, told who drops", async () => {
  for (const agent of ["developer", "other:product-owner", "xenomoon:developer"]) {
    const r = await decide(agent, "drop");
    assert.equal(r.behavior, "deny", agent);
    assert.match(String(r.message), /product-owner \(business findings\) or the senior-analyst/);
    assert.match(String(r.message), new RegExp(`this call: ${agent}`));
  }
  const w = await decide("main", "drop", "fg-call", "sub-42");
  assert.equal(w.behavior, "deny");
  assert.match(String(w.message), /untracked background worker/);
});

void test("undrop (#214): allowed like drop for the two droppers, foreground or background; others refused", async () => {
  for (const agent of ["product-owner", "xenomoon:senior-analyst"]) {
    assert.equal((await decide(agent, "undrop")).behavior, "allow", agent);
    assert.equal((await decide(agent, "undrop", "bg-call")).behavior, "allow", agent);
  }
  const r = await decide("developer", "undrop");
  assert.equal(r.behavior, "deny");
  assert.match(String(r.message), /product-owner \(business findings\) or the senior-analyst/);
});

void test("product-owner: every op other than drop is refused and names who calls it", async () => {
  for (const op of ["design", "findings", "publish"])
    for (const agent of ["product-owner", "xenomoon:product-owner"]) {
      const r = await decide(agent, op);
      assert.equal(r.behavior, "deny", `${agent} ${op}`);
      assert.match(String(r.message), /may only drop business findings with op "drop"/);
      assert.match(
        String(r.message),
        /senior-analyst \(Stop 1, op "design"\) or the main session \(the Design attack, Stop 2 with op "findings", and op "publish"\)/,
      );
    }
});

void test("the senior-analyst's other rules and the main session stay as before", async () => {
  assert.equal((await decide("senior-analyst", "design", "bg-call")).behavior, "deny");
  assert.equal((await decide("senior-analyst", "publish")).behavior, "deny");
  assert.equal((await decide("senior-analyst", "findings")).behavior, "allow");
  assert.equal((await decide("main", "drop")).behavior, "allow", "the tool refuses it, not here");
});
