// #128: a command nested past the shell reader's depth budget (READ_DEPTH) is unreadable, and an
// unreadable command is REFUSED. `readCommand` and `readHookFacts` throw `ShellTooDeep` instead of
// answering all-false facts; the consequential-action hook (rules loaded, and blind with only the
// issue classifier) denies it, naming the depth; the shell hooks fed by `readHookFacts` take their
// could-not-read path. Below the budget every answer is the one it was.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { readCommand, readHookFacts } from "./consequential.read.js";
import { parseJSON } from "./json.js";
import { READ_DEPTH, ShellTooDeep } from "./shell-read.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOKS = path.join(HERE, "..", "..", "plugin", "hooks");
const GATE = path.join(HOOKS, "consequential-gate.mjs");

const dirs = /** @type {string[]} */ ([]);
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
/** A fresh temp folder, removed after the file. @param {string} tag */
const tmp = (tag) => {
  const d = realpathSync(mkdtempSync(path.join(os.tmpdir(), tag)));
  dirs.push(d);
  return d;
};

/** `inner` inside `n` substitutions written one inside the other (double-quoted when `dq`).
 * @param {number} n @param {string} inner @param {boolean} [dq] */
const nest = (n, inner, dq = false) =>
  dq
    ? 'echo "$('.repeat(n) + inner + ')"'.repeat(n)
    : "echo " + "$(echo ".repeat(n) + inner + ")".repeat(n);
const DEEP = READ_DEPTH + 50;
const BELOW = 150;

/** Run a hook on one payload; null when it says nothing. @param {string[]} argv
 * @param {Record<string, unknown>} payload */
function decision(argv, payload) {
  const r = spawnSync(argv[0] ?? "node", argv.slice(1), {
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: 20000,
  });
  assert.equal(r.status, 0, r.stderr);
  if (r.stdout.trim() === "") return null;
  const out =
    /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (
      parseJSON(r.stdout)
    ).hookSpecificOutput;
  return { decision: out.permissionDecision, reason: out.permissionDecisionReason };
}
const TOO_DEEP = /nested too deep to read/;

test("#128 readCommand: past the budget it throws ShellTooDeep; below it the facts are read", () => {
  for (const dq of [false, true])
    assert.throws(() => readCommand(nest(DEEP, "ls", dq)), ShellTooDeep, `dq ${dq}`);
  assert.equal(readCommand(nest(BELOW, "git push", true)).push, true);
  assert.equal(readCommand(nest(BELOW, "ls")).push, false);
});

test("#128 readHookFacts: past the budget it throws ShellTooDeep; below it the facts are read", () => {
  assert.throws(() => readHookFacts(nest(DEEP, "ls")), ShellTooDeep);
  assert.deepEqual(readHookFacts(nest(BELOW, "git commit -m x", true)), {
    commit: true,
    gitMutate: true,
  });
});

test("#128 consequential hook: a command nested past the budget is denied, naming the depth", () => {
  const cwd = tmp("xm-deep-gate-");
  for (const extra of [{}, { agent_id: "a1" }]) {
    const d = decision(["node", GATE], {
      tool_input: { command: nest(DEEP, "ls") },
      cwd,
      ...extra,
    });
    assert.equal(d?.decision, "deny", JSON.stringify(extra));
    assert.match(d?.reason ?? "", TOO_DEEP);
  }
  const below = { tool_input: { command: nest(BELOW, "ls") }, cwd };
  assert.equal(decision(["node", GATE], below), null, "below the budget: allowed, as before");
});

test("#128 consequential hook, blind: the issue classifier's read past the budget is denied", () => {
  // A copy of the hook with only the issue classifier and the reader beside it: the other matchers
  // cannot load, so the command meets `issueDenials` alone.
  const root = tmp("xm-deep-blind-");
  mkdirSync(path.join(root, "plugin", "hooks"), { recursive: true });
  mkdirSync(path.join(root, "ui", "lib"), { recursive: true });
  copyFileSync(GATE, path.join(root, "plugin", "hooks", "consequential-gate.mjs"));
  for (const f of ["consequential.issue.js", "shell-read.js", "shell-read.scan.js"])
    copyFileSync(path.join(HERE, f), path.join(root, "ui", "lib", f));
  const gate = ["node", path.join(root, "plugin", "hooks", "consequential-gate.mjs")];
  const d = decision(gate, { tool_input: { command: nest(DEEP, "ls") }, cwd: root });
  assert.equal(d?.decision, "deny");
  assert.match(d?.reason ?? "", TOO_DEEP);
  assert.equal(decision(gate, { tool_input: { command: nest(BELOW, "ls") }, cwd: root }), null);
});

test("#128 main-loop role hook: past the budget a git command takes the could-not-read deny", () => {
  const hook = ["bash", path.join(HOOKS, "block-main-loop-mutations.sh")];
  const run = (/** @type {string} */ command) => decision(hook, { tool_input: { command } });
  assert.equal(run(nest(DEEP, "git status", true))?.decision, "deny");
  assert.equal(run(nest(BELOW, "git status", true)), null, "below the budget a read stays open");
  assert.equal(run(nest(BELOW, "git commit -m x", true))?.decision, "deny", "as before");
});

test("#128 commit hook: past the budget a command naming commit takes the could-not-read ask", () => {
  const cwd = tmp("xm-deep-commit-");
  const hook = ["bash", path.join(HOOKS, "commit-gate.sh")];
  const deep = decision(hook, {
    tool_input: { command: nest(DEEP, "git commit -m x", true) },
    cwd,
  });
  assert.equal(deep?.decision, "ask");
  assert.match(deep?.reason ?? "", /could not run its shell reader/);
  const below = decision(hook, {
    tool_input: { command: nest(BELOW, "git commit -m x", true) },
    cwd,
  });
  assert.equal(below?.decision, "deny", "below the budget: the typed-commit deny, as before");
});
