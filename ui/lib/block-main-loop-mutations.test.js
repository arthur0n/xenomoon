// The main-loop role gate (plugin/hooks/block-main-loop-mutations.sh) run as a real process (#138):
// a PreToolUse payload on stdin, the decision read from stdout. The hook is only spawned.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJSON } from "./json.js";

const HOOK = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "plugin",
  "hooks",
  "block-main-loop-mutations.sh",
);

/** @param {string} bin @returns {string} the tool's path, or "" */
const which = (bin) =>
  spawnSync("bash", ["-c", `command -v ${bin}`], { encoding: "utf8" }).stdout.trim();
const skip = ["jq", "bash", "node"].some((b) => !which(b)) && "jq, bash or node not on PATH";

/** A PATH holding only what the hook needs besides node, for the "reader unavailable" case. */
const noNodeDir = mkdtempSync(path.join(os.tmpdir(), "block-main-loop-"));
for (const b of ["jq", "cat", "grep", "dirname", "head"]) {
  const p = which(b);
  if (p) symlinkSync(p, path.join(noNodeDir, b));
}
after(() => {
  rmSync(noNodeDir, { recursive: true, force: true });
});

/** Run the hook on one command. @param {string} command
 * @param {{ agentId?: string, noNode?: boolean }} [o]
 * @returns {"deny" | "silent" | string} the permission decision, "silent" for no output */
function run(command, o = {}) {
  const payload = { tool_input: { command }, ...(o.agentId ? { agent_id: o.agentId } : {}) };
  // CLAUDE_PLUGIN_ROOT set as in a real session: the old add+commit carve-out keyed on it.
  const env = {
    ...process.env,
    CLAUDE_PLUGIN_ROOT: path.dirname(path.dirname(HOOK)),
    ...(o.noNode ? { PATH: noNodeDir } : {}),
  };
  const r = spawnSync(which("bash"), [HOOK], {
    input: JSON.stringify(payload),
    env,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  if (r.stdout.trim() === "") return "silent";
  const out =
    /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (
      parseJSON(r.stdout)
    ).hookSpecificOutput;
  if (out.permissionDecision === "deny")
    assert.match(out.permissionDecisionReason, /issuekit commit <N>/);
  return out.permissionDecision;
}

/** @param {string[]} cmds @param {string} want @param {{ agentId?: string, noNode?: boolean }} [o] */
const expectAll = (cmds, want, o) => {
  for (const cmd of cmds) assert.equal(run(cmd, o), want, cmd);
};

test("main loop: a typed commit is denied, add+commit included (no carve-out)", { skip }, () => {
  expectAll(["git commit -m x", "git add a && git commit -m x"], "deny");
});

test("main loop: push and reset are denied, through rtk, -C and sh -c", { skip }, () => {
  expectAll(["rtk git -C repo push", 'sh -c "git reset --hard"'], "deny");
});

test("main loop: quoted text is not a command", { skip }, () => {
  expectAll(['echo "git push"', 'issuekit commit 5 -m "fix; git push later"'], "silent");
});

test("main loop: read-only git stays open", { skip }, () => {
  expectAll(["git status", "git log", "git branch", "git worktree list"], "silent");
  expectAll(["git add a b", "rtk git -C repo add -A"], "silent");
});

test("a sub-agent keeps full git access", { skip }, () => {
  expectAll(["git commit -m x"], "silent", { agentId: "a1" });
});

test("reader unavailable (no node): git is denied, anything else passes", { skip }, () => {
  expectAll(["git push"], "deny", { noNode: true });
  expectAll(["ls"], "silent", { noNode: true });
});
