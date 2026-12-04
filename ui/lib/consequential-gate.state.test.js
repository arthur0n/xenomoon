// State-file refusal in the hook (#124): an edit of the project's tasks.json / settings.json is
// denied with the shared message; another .xenomoon file passes. Two child processes, no more.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJSON } from "./json.js";
import { EDIT_TOOLS, protectedStateDeny } from "./project-paths.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const GATE = path.join(here, "..", "..", "plugin", "hooks", "consequential-gate.mjs");
const project = mkdtempSync(path.join(os.tmpdir(), "xm-state-hook-"));
mkdirSync(path.join(project, ".xenomoon"));
after(() => {
  rmSync(project, { recursive: true, force: true });
});

/** The hook's stdout for one edit call by a sub-agent. @param {string} tool @param {string} file
 * @param {string} [cwd] the session's folder (default: the project) */
function hook(tool, file, cwd = project) {
  const payload = {
    tool_name: tool,
    tool_input: { file_path: file },
    agent_id: "a1",
    cwd,
  };
  const r = spawnSync("node", [GATE], { input: JSON.stringify(payload), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test("the hook denies a relative .. edit of tasks.json with the shared message", () => {
  const out =
    /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (
      parseJSON(hook("Write", "src/../.xenomoon/tasks.json"))
    ).hookSpecificOutput;
  assert.equal(out.permissionDecision, "deny");
  assert.equal(out.permissionDecisionReason, protectedStateDeny("tasks.json"));
});

test("a child-bound session's Write to the workspace root's tasks.json is denied", () => {
  const child = path.join(project, "app");
  mkdirSync(path.join(child, ".xenomoon"), { recursive: true }); // the session resolves to the child
  const repos = [{ name: "app", path: "app", remote: "git@github.com:octo/app.git" }];
  writeFileSync(path.join(project, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  try {
    const out = /** @type {{ hookSpecificOutput: { permissionDecision: string } }} */ (
      parseJSON(hook("Write", path.join(project, ".xenomoon", "tasks.json"), child))
    ).hookSpecificOutput;
    assert.equal(out.permissionDecision, "deny");
  } finally {
    rmSync(path.join(project, ".xenomoon", "workspace.json"));
  }
});

test("the hook stays silent on an edit of another .xenomoon file", () => {
  assert.equal(hook("Edit", ".xenomoon/debrief-queue.md"), "");
});

test("hooks.json runs the gate on every edit tool in EDIT_TOOLS", () => {
  const pre =
    /** @type {{ hooks: { PreToolUse: { matcher?: string, hooks: { command: string }[] }[] } }} */ (
      parseJSON(readFileSync(path.join(path.dirname(GATE), "hooks.json"), "utf8"))
    ).hooks.PreToolUse;
  const wired = pre
    .filter((e) => e.hooks.some((h) => h.command.includes("consequential-gate.mjs")))
    .flatMap((e) => (e.matcher ?? "").split("|"));
  const missing = [...EDIT_TOOLS].filter((t) => !wired.includes(t));
  assert.deepEqual(
    missing,
    [],
    `add ${missing.join("|")} to the PreToolUse "Edit|Write|MultiEdit|NotebookEdit" entry that runs consequential-gate.mjs in plugin/hooks/hooks.json`,
  );
});
