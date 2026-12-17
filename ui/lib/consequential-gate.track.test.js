// #197: the terminal hook refuses a hand-typed branch that would track a base, naming
// `issuekit worktree`, for the main agent and a sub-agent; a branch with --no-track passes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { TRACK_BASE_DENY } from "./consequential.track.js";

const GATE = fileURLToPath(new URL("../../plugin/hooks/consequential-gate.mjs", import.meta.url));
const project = mkdtempSync(path.join(os.tmpdir(), "xm-track-gate-"));
mkdirSync(path.join(project, ".xenomoon"));
after(() => {
  rmSync(project, { recursive: true, force: true });
});

/** @typedef {{ permissionDecision: string, permissionDecisionReason: string }} Out */

/** The hook's answer for one command. @param {string} command @param {string} [agentId]
 * @returns {Out | null} */
function gate(command, agentId) {
  const payload = { tool_name: "Bash", tool_input: { command }, cwd: project };
  const input = JSON.stringify(agentId ? { ...payload, agent_id: agentId } : payload);
  const r = spawnSync("node", [GATE], { input, encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout) return null;
  /** @type {unknown} */ const parsed = JSON.parse(r.stdout);
  return /** @type {{ hookSpecificOutput: Out }} */ (parsed).hookSpecificOutput;
}

test("the hook denies a branch that would track a base, naming issuekit worktree", () => {
  for (const agentId of ["", "a1"]) {
    const out = gate("git switch -C x origin/develop", agentId);
    assert.equal(out?.permissionDecision, "deny", agentId);
    const reason = out?.permissionDecisionReason ?? "";
    assert.ok(reason.includes(TRACK_BASE_DENY), agentId);
    assert.ok(reason.includes("issuekit worktree <N>"), agentId);
  }
});

test("the hook does not deny a branch made with --no-track", () => {
  const out = gate("git branch --no-track x origin/develop", "a1");
  assert.notEqual(out?.permissionDecision, "deny");
});
