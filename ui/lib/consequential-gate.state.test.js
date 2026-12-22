// State-file refusal in the hook (#124): an edit of the project's tasks.json / settings.json is
// denied with the shared message; another .xenomoon file passes. Two child processes, no more.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJSON } from "./json.js";
import {
  EDIT_TOOLS,
  PROTECTED_READ_DENY,
  READ_TOOLS,
  protectedStateDeny,
} from "./project-paths.js";
import { MAIN_CHECKOUT_EDIT_DENY } from "./main-checkout-edit.js";
import { LIBRARY_RECORD_DENY } from "./library-paths.js";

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

test("the hook denies the main thread's Write of a library record with the shared message", () => {
  const payload = { tool_name: "Write", tool_input: { file_path: "docs/library/decisions/x.md" }, cwd: project }; // prettier-ignore
  const r = spawnSync("node", [GATE], { input: JSON.stringify(payload), encoding: "utf8" });
  const out = /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (parseJSON(r.stdout)).hookSpecificOutput; // prettier-ignore
  assert.equal(out.permissionDecision, "deny");
  assert.equal(out.permissionDecisionReason, LIBRARY_RECORD_DENY);
  assert.equal(hook("Write", "docs/library/project.md"), "");
});

// #222: a Read of owner-rules.json is denied with the neutral message; tasks.json and a project
// Grep stay silent. One spawn per call.
test("the hook denies a Read of owner-rules.json; a Read of tasks.json and a project Grep pass", () => {
  const out = /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (
    parseJSON(hook("Read", "src/../.xenomoon/owner-rules.json"))
  ).hookSpecificOutput; // prettier-ignore
  assert.equal(out.permissionDecision, "deny");
  assert.equal(out.permissionDecisionReason, PROTECTED_READ_DENY);
  assert.equal(hook("Read", ".xenomoon/tasks.json"), "");
  const grep = { tool_name: "Grep", tool_input: { pattern: "x", path: project }, agent_id: "a1", cwd: project }; // prettier-ignore
  const r = spawnSync("node", [GATE], { input: JSON.stringify(grep), encoding: "utf8" });
  assert.equal(r.stdout, "", r.stderr);
});

test("the hook denies an edit of a saved chat (#176) with the shared message", () => {
  const out = /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (
    parseJSON(hook("Write", ".xenomoon/chat/s-1.json"))
  ).hookSpecificOutput; // prettier-ignore
  assert.equal(out.permissionDecision, "deny");
  assert.equal(out.permissionDecisionReason, protectedStateDeny("chat/"));
});

test("the hook stays silent on an edit of another .xenomoon file", () => {
  assert.equal(hook("Edit", ".xenomoon/debrief-queue.md"), "");
});

test("hooks.json runs the gate on every tool in EDIT_TOOLS and READ_TOOLS", () => {
  const pre =
    /** @type {{ hooks: { PreToolUse: { matcher?: string, hooks: { command: string }[] }[] } }} */ (
      parseJSON(readFileSync(path.join(path.dirname(GATE), "hooks.json"), "utf8"))
    ).hooks.PreToolUse;
  const wired = pre
    .filter((e) => e.hooks.some((h) => h.command.includes("consequential-gate.mjs")))
    .flatMap((e) => (e.matcher ?? "").split("|"));
  const missing = [...EDIT_TOOLS, ...READ_TOOLS].filter((t) => !wired.includes(t));
  assert.deepEqual(
    missing,
    [],
    `add ${missing.join("|")} to a PreToolUse entry that runs consequential-gate.mjs in plugin/hooks/hooks.json`,
  );
});

/** The hook's stdout for one Bash command, from the main loop or a sub-agent.
 * @param {string} command @param {boolean} sub */
function hookBash(command, sub) {
  const payload = { tool_name: "Bash", tool_input: { command }, cwd: project, ...(sub ? { agent_id: "a1" } : {}) }; // prettier-ignore
  const r = spawnSync("node", [GATE], { input: JSON.stringify(payload), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test("the hook denies a typed git worktree add for main and a sub-agent, naming issuekit worktree; list passes", () => {
  const cases = /** @type {[string, boolean][]} */ ([
    ["git worktree add -b x ../w origin/main", false],
    ["git worktree add ../w existing", true],
  ]);
  for (const [cmd, sub] of cases) {
    const out =
      /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (
        parseJSON(hookBash(cmd, sub))
      ).hookSpecificOutput;
    assert.equal(out.permissionDecision, "deny", cmd);
    assert.match(out.permissionDecisionReason, /issuekit worktree/, cmd);
  }
  assert.doesNotMatch(hookBash("git worktree list", true), /issuekit worktree/);
});

// #125 fix round 1: with the matchers unreachable (the hook copied alone, no framework beside it),
// the shape-only fallback still refuses a worktree add, naming issuekit worktree.
test("the hook's blind fallback denies a worktree add when the matchers cannot be loaded", () => {
  const lone = mkdtempSync(path.join(os.tmpdir(), "xm-blind-hook-"));
  try {
    const hooks = path.join(lone, "plugin", "hooks");
    mkdirSync(hooks, { recursive: true });
    const gate = path.join(hooks, "consequential-gate.mjs");
    copyFileSync(GATE, gate);
    const payload = { tool_name: "Bash", tool_input: { command: "sh -c 'git worktree add ../w b'" }, cwd: project, agent_id: "a1" }; // prettier-ignore
    const r = spawnSync("node", [gate], { input: JSON.stringify(payload), encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const out =
      /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (
        parseJSON(r.stdout)
      ).hookSpecificOutput;
    assert.equal(out.permissionDecision, "deny");
    assert.match(out.permissionDecisionReason, /issuekit worktree <N>/);
    assert.match(out.permissionDecisionReason, /shape alone/);
  } finally {
    rmSync(lone, { recursive: true, force: true });
  }
});

// #125 line 11: a sub-agent's Write to a file in the main checkout of a project built in worktrees
// is denied by the hook with the shared message; the same file passes once worktree is false.
test("the hook denies a sub-agent's edit of the main checkout under pr-into-main", () => {
  const settings = path.join(project, ".xenomoon", "settings.json");
  const block = { way: "pr-into-main", main: "main", goLive: "none" };
  try {
    writeFileSync(settings, JSON.stringify({ waysOfWorking: block }));
    const out = /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (
      parseJSON(hook("Write", path.join(project, "src", "a.js")))
    ).hookSpecificOutput; // prettier-ignore
    assert.equal(out.permissionDecision, "deny");
    assert.equal(out.permissionDecisionReason, MAIN_CHECKOUT_EDIT_DENY);
    writeFileSync(settings, JSON.stringify({ waysOfWorking: { ...block, worktree: false } }));
    assert.equal(hook("Write", path.join(project, "src", "a.js")), "");
  } finally {
    rmSync(settings, { force: true });
  }
});

// #138 row 6: the hook reads the command once; text inside a quoted argument is never a push.
test("the hook is silent on a push quoted in an issuekit commit message, and asks on a real push", () => {
  assert.equal(hookBash('issuekit commit 5 -m "fix; git push later"', false), "");
  const out = /** @type {{ hookSpecificOutput: { permissionDecision: string } }} */ (
    parseJSON(hookBash("git push origin main", false))
  ).hookSpecificOutput;
  assert.equal(out.permissionDecision, "ask");
});
