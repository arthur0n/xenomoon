// #159: the merge refusal of a project session lives in the server layer only. A terminal session
// (the hook alone) still ASKS a hand-typed PR merge, word for word as before.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { MERGE_ASK } from "./consequential.js";

const GATE = fileURLToPath(new URL("../../plugin/hooks/consequential-gate.mjs", import.meta.url));
const project = mkdtempSync(path.join(os.tmpdir(), "xm-merge-door-"));
mkdirSync(path.join(project, ".xenomoon"));
after(() => {
  rmSync(project, { recursive: true, force: true });
});

test("the terminal hook still asks a hand-typed PR merge with the merge question", () => {
  for (const command of ["issuekit pr merge 12 --when-green", "gh pr merge 12"]) {
    const input = JSON.stringify({ tool_input: { command }, cwd: project });
    const r = spawnSync("node", [GATE], { input, encoding: "utf8", timeout: 20000 });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "ask",
        permissionDecisionReason: MERGE_ASK,
      },
    });
  }
});
