// A new agent under the owner's pause (#159 plan row 10): the approver refuses a spawn (Agent) by
// the main session or a sub-agent with the pause line, lets a message to a running agent through,
// and allows spawns again after "continue". The real pause file under a temp project is read
// through the approver's default reader (readPause(PROJECT_DIR)).
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-sessperm-pause-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const { makeCallerQueue, makeCanUseTool } = await import("./session-permissions.js");
const { clearPause, pausePath, setPause } = await import("../features/tasks/pause.js");

const SINCE = "2026-12-10T10:00:00.000Z";
beforeEach(() => {
  clearPause(project);
});

/** The approver's decision for one call, and the cards it opened.
 * @param {string} toolName @param {Record<string, unknown>} input
 * @param {{ agent?: string, agentID?: string, policy?: string, onCard?: () => void }} [c] */
async function decide(toolName, input, c = {}) {
  /** @type {string[]} */ const waited = [];
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: c.policy ?? "all", autonomousActive: false }),
    sessionAllowed: new Set(),
    waitFor: /** @type {any} */ (
      async (/** @type {string} */ kind) => {
        waited.push(kind);
        c.onCard?.();
        return { allow: true };
      }
    ),
    log: () => undefined,
    agentByTool: new Map(c.agent ? [["tu-1", c.agent]] : []),
    callers: makeCallerQueue(),
  });
  const r = /** @type {{ behavior: string, message?: string }} */ (
    await canUse(toolName, input, {
      toolUseID: "tu-1",
      requestId: "r1",
      signal: new AbortController().signal,
      agentID: c.agentID,
    })
  );
  return { r, waited };
}

const SPAWN = { description: "build", prompt: "do it", subagent_type: "xenomoon:qa" };

/** @param {{ behavior: string, message?: string }} r @param {string} since */
function assertPauseRefusal(r, since) {
  assert.equal(r.behavior, "deny");
  assert.match(r.message ?? "", /^A new agent refused: the project is paused since /);
  assert.ok(r.message?.includes(since), r.message);
  assert.match(r.message ?? "", /only the owner's "continue" ends it/);
  assert.match(r.message ?? "", /finish the piece you are on/);
}

void test("paused: the main session's new agent is refused with the pause line and no card", async () => {
  setPause(project, SINCE);
  const { r, waited } = await decide("Agent", SPAWN);
  assertPauseRefusal(r, SINCE);
  assert.deepEqual(waited, []);
});

void test("paused: a sub-agent's own spawn (tracked or only named by agentID) is refused", async () => {
  setPause(project, SINCE);
  for (const c of [{ agent: "xenomoon:qa" }, { agentID: "a-1" }]) {
    const { r } = await decide("Agent", SPAWN, c);
    assertPauseRefusal(r, SINCE);
  }
});

void test("paused: a message to a running agent is not refused", async () => {
  setPause(project, SINCE);
  const { r } = await decide("SendMessage", { to: "builder", message: "go on" });
  assert.equal(r.behavior, "allow");
});

void test("not paused: a new agent goes on as today (policy all allows it)", async () => {
  const { r } = await decide("Agent", SPAWN);
  assert.equal(r.behavior, "allow");
});

void test("after continue: a new agent is allowed again", async () => {
  setPause(project, SINCE);
  assert.equal((await decide("Agent", SPAWN)).r.behavior, "deny");
  clearPause(project);
  assert.equal((await decide("Agent", SPAWN)).r.behavior, "allow");
});

// #168 F9: an external dispatch (Kimi, Hermes, Codex) is refused like a new agent.
const EXTERNAL = ["mcp__ui__kimi", "mcp__ui__hermes", "mcp__ui__hermes_feedback", "mcp__ui__codex"];

void test("paused: a Kimi, Hermes or Codex dispatch is refused with the pause line, no card", async () => {
  setPause(project, SINCE);
  for (const tool of EXTERNAL) {
    const { r, waited } = await decide(tool, { task: "look" });
    assertPauseRefusal(r, SINCE);
    assert.deepEqual(waited, [], tool);
  }
});

void test("not paused: a Kimi, Hermes or Codex dispatch is allowed", async () => {
  for (const tool of EXTERNAL) {
    const { r } = await decide(tool, { task: "look" });
    assert.equal(r.behavior, "allow", tool);
  }
});

void test("paused: the tasks tool (the owner's continue), ask and form stay allowed", async () => {
  setPause(project, SINCE);
  for (const [tool, input] of /** @type {const} */ ([
    ["mcp__ui__tasks", { op: "continue" }],
    ["mcp__ui__ask", { question: "Which?" }],
    ["mcp__ui__form", { title: "t" }],
  ])) {
    const { r } = await decide(tool, input);
    assert.equal(r.behavior, "allow", tool);
  }
});

void test("an unreadable pause file still refuses, since an unknown time", async () => {
  mkdirSync(path.dirname(pausePath(project)), { recursive: true });
  writeFileSync(pausePath(project), "{not json");
  const { r } = await decide("Agent", SPAWN);
  assertPauseRefusal(r, "an unknown time");
});

// Codex and Hermes are flow actions with no card; Kimi and Hermes feedback ask one.
void test("a call approved on its card after the pause came is refused with the pause line", async () => {
  for (const tool of ["mcp__ui__kimi", "mcp__ui__hermes_feedback"]) {
    clearPause(project);
    const { r, waited } = await decide(
      tool,
      { task: "look" },
      {
        policy: "ask",
        onCard: () => setPause(project, SINCE),
      },
    );
    assert.deepEqual(waited, ["permission"], tool);
    assertPauseRefusal(r, SINCE);
  }
});
