// #128: a Bash command nested past the shell reader's depth budget (READ_DEPTH) is unreadable, and
// the web UI permission layer REFUSES it on every path that reads a command — the consequential
// gate, the exported classifier and the main-loop role gate — naming the depth; no uncaught throw,
// no silent allow. Below the budget every answer is the one it was.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// config.js resolves PROJECT_DIR at import: point it at a throwaway project first.
const root = mkdtempSync(path.join(tmpdir(), "xm-uicontrol-deep-"));
const project = path.join(root, "app");
mkdirSync(project);
process.env.GAME_DIR = project;
after(() => {
  rmSync(root, { recursive: true, force: true });
});

const { classifyConsequential, orchestratorGate, preToolGate } = await import("./ui-control.js");
const { getActionPolicy } = await import("./config.js");
const { READ_DEPTH } = await import("../../lib/shell-read.js");

/** `inner` inside `n` substitutions written one inside the other.
 * @param {number} n @param {string} inner */
const nest = (n, inner) => "echo " + "$(echo ".repeat(n) + inner + ")".repeat(n);
const DEEP = READ_DEPTH + 50;
const BELOW = 150;
const TOO_DEEP = /nested too deep to read/;

/** The deps of one Bash call from `agent`; records any human question.
 * @param {string} command @param {string} agent @param {string[]} asked */
const deps = (command, agent, asked = []) => ({
  session: { autonomousActive: false },
  waitFor: async (/** @type {string} */ kind) => {
    asked.push(kind);
    return { allow: false };
  },
  log: () => {},
  toolName: "Bash",
  input: { command },
  agent,
});

test("#128 preToolGate: a too-deep command is denied for the main loop and a sub-agent, naming the depth", async () => {
  for (const agent of ["main", "developer"]) {
    const asked = /** @type {string[]} */ ([]);
    const res = await preToolGate(deps(nest(DEEP, "git push origin main"), agent, asked));
    assert.equal(res?.behavior, "deny", agent);
    assert.match(res?.behavior === "deny" ? res.message : "", TOO_DEEP, agent);
    assert.deepEqual(asked, [], agent);
  }
});

test("#128 classifyConsequential: a too-deep command is one denial naming the depth", () => {
  const r = classifyConsequential(nest(DEEP, "ls"), getActionPolicy(), "developer");
  assert.equal(r.denials.length, 1);
  assert.match(r.denials[0] ?? "", TOO_DEEP);
  assert.deepEqual([r.questions, r.kinds], [[], []]);
});

test("#128 orchestratorGate: a too-deep main-loop command is denied, naming the depth", () => {
  const res = orchestratorGate(deps(nest(DEEP, "ls"), "main"));
  assert.equal(res?.behavior, "deny");
  assert.match(res?.behavior === "deny" ? res.message : "", TOO_DEEP);
});

test("#128 below the budget every answer is the one it was", async () => {
  const policy = getActionPolicy();
  assert.equal(await preToolGate(deps(nest(BELOW, "ls"), "developer")), null);
  assert.equal(orchestratorGate(deps(nest(BELOW, "ls"), "main")), null);
  assert.deepEqual(classifyConsequential(nest(BELOW, "ls"), policy, "developer"), {
    denials: [],
    questions: [],
    kinds: [],
  });
  const tree = orchestratorGate(deps(`${nest(BELOW, "ls")} && git commit -m x`, "main"));
  assert.equal(tree?.behavior, "deny");
  assert.match(
    tree?.behavior === "deny" ? tree.message : "",
    /Mutating git is refused for the main session.*commit with `issuekit commit <N>`/s,
  );
  const push = classifyConsequential(
    `${nest(BELOW, "ls")} && git push origin main`,
    policy,
    "developer",
  );
  assert.equal(push.denials.length, 1);
  assert.doesNotMatch(push.denials[0] ?? "", TOO_DEEP);
});
