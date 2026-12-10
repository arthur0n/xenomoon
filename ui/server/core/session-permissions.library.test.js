// The approver refuses any agent's edit (the main loop's too, ahead of its own role rule) of a library record (#76) before the policy allow, with the
// shared message; a plain library file goes on to the policy. GAME_DIR is a temp dir.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-sessperm-lib-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});
const { makeCallerQueue, makeCanUseTool } = await import("./session-permissions.js");
const { LIBRARY_RECORD_DENY } = await import("../../lib/library-paths.js");

test("policy all: any agent's Write of a record is denied, a sub-agent's of project.md allowed", async () => {
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: "all", autonomousActive: false }),
    sessionAllowed: new Set(),
    waitFor: /** @type {any} */ (async () => ({})),
    log: () => undefined,
    agentByTool: new Map([["lr-sub", "developer"]]),
    callers: makeCallerQueue(),
  });
  const opts = { toolUseID: "lr1", requestId: "r1", signal: new AbortController().signal };
  /** The decision for a Write of `rel`, by the main loop or a sub-agent.
   * @param {string} rel @param {string} [agentID] */
  const write = async (rel, agentID) =>
    /** @type {{ behavior: string, message?: string }} */ (
      await canUse("Write", { file_path: path.join(project, rel), content: "x" }, agentID ? { ...opts, toolUseID: "lr-sub", agentID } : opts) // prettier-ignore
    );
  for (const agentID of [undefined, "worker-1"]) {
    const rec = await write("docs/library/decisions/x.md", agentID);
    assert.equal(rec.behavior, "deny", agentID);
    assert.equal(rec.message, LIBRARY_RECORD_DENY, agentID);
  }
  const p = await write("docs/library/project.md", "worker-1");
  assert.equal(p.behavior, "allow", p.message);
});
