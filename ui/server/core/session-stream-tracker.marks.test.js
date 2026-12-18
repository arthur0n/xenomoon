// A spawn's foreground/background mark outlives a server restart (#214, slice 3): the tracker saves
// its spawn marks to <project>/.xenomoon/spawn-marks.json, so a Design agent resumed with
// SendMessage after a restart still reads "fg". A restart is a fresh module instance (a query
// string on the import); GAME_DIR is a temp dir.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-marks-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});
const marksFile = path.join(project, ".xenomoon", "spawn-marks.json");

let restarts = 0;
/** A fresh tracker module, as after a server restart.
 * @returns {Promise<typeof import("./session-stream-tracker.js")>} */
async function freshTracker() {
  restarts += 1;
  const mod = /** @type {unknown} */ (await import(`./session-stream-tracker.js?restart=${restarts}`)); // prettier-ignore
  return /** @type {typeof import("./session-stream-tracker.js")} */ (mod);
}

/** The saved marks file, read. @returns {[string, string][]} */
function readMarks() {
  /** @type {unknown} */
  const raw = JSON.parse(readFileSync(marksFile, "utf8"));
  return /** @type {[string, string][]} */ (raw);
}

/** An assistant message carrying one tool_use.
 * @param {string} id @param {string | null} parent @param {string | undefined} agent
 * @param {string} name @param {Record<string, unknown>} [input] */
const toolUse = (id, parent, agent, name, input = {}) =>
  /** @type {import("@anthropic-ai/claude-agent-sdk").SDKMessage} */ (
    /** @type {unknown} */ ({
      type: "assistant",
      parent_tool_use_id: parent,
      subagent_type: agent,
      message: { content: [{ type: "tool_use", id, name, input }] },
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

void test("marks: after a restart and a new main spawn first, a resumed child still reads fg", async () => {
  const before = await freshTracker();
  before.trackMessage(toolUse("design-spawn", null, undefined, "Agent"), deps());
  before.trackMessage(toolUse("bg-spawn", null, undefined, "Agent", { run_in_background: true }), deps()); // prettier-ignore

  const now = await freshTracker();
  const d = deps();
  now.trackMessage(toolUse("new-main-spawn", null, undefined, "Agent"), d);
  now.trackMessage(toolUse("resumed-call", "design-spawn", "senior-analyst", "Bash"), d);
  now.trackMessage(toolUse("bg-child-call", "bg-spawn", "developer", "Bash"), d);
  assert.equal(now.ancestryOf("resumed-call"), "fg", "the resumed agent keeps its foreground mark");
  assert.equal(now.ancestryOf("bg-child-call"), "bg");
  const saved = readMarks();
  assert.deepEqual(
    saved.map(([id]) => id),
    ["design-spawn", "bg-spawn", "new-main-spawn"],
    "saved marks first, new ones after them",
  );
});

void test("marks: a bad file is ignored, so an unseen parent stays unknown (fails closed)", async () => {
  mkdirSync(path.dirname(marksFile), { recursive: true });
  writeFileSync(marksFile, "{not json");
  const t = await freshTracker();
  t.trackMessage(toolUse("bad-call", "design-spawn", "senior-analyst", "Bash"), deps());
  assert.equal(t.ancestryOf("bad-call"), "unknown");

  writeFileSync(
    marksFile,
    JSON.stringify([
      ["odd-spawn", "admin"],
      ["ok-spawn", "fg"],
    ]),
  );
  const u = await freshTracker();
  u.trackMessage(toolUse("odd-call", "odd-spawn", "senior-analyst", "Bash"), deps());
  u.trackMessage(toolUse("ok-call", "ok-spawn", "senior-analyst", "Bash"), deps());
  assert.equal(u.ancestryOf("odd-call"), "unknown", "a mark that is not fg/bg/unknown is dropped");
  assert.equal(u.ancestryOf("ok-call"), "fg");
});

void test("marks: the file keeps the newest 2000 spawns", async () => {
  mkdirSync(path.dirname(marksFile), { recursive: true });
  const many = Array.from({ length: 2100 }, (_, i) => [`old-${i}`, "fg"]);
  writeFileSync(marksFile, JSON.stringify(many));
  const t = await freshTracker();
  t.trackMessage(toolUse("newest", null, undefined, "Agent"), deps());
  const ids = readMarks().map(([id]) => id);
  assert.equal(ids.length, 2000);
  assert.equal(ids[0], "old-101", "the oldest are dropped");
  assert.equal(ids[1999], "newest");
});
