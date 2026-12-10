// skills-view: the session lists and their drafts, the overrides to save, the per-agent blocks,
// drafts and changes, and the save outcome of the Skills window.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agentBlocks,
  agentFirstDraft,
  agentSkillChanges,
  canSaveSkills,
  firstDraft,
  isAgentSkillsAnswer,
  isSkillsAnswer,
  saveOutcome,
  sessionLists,
  sessionOverrides,
  SKILLS_SAVE_FAILED,
  toggle,
  toggleAgentSkill,
} from "./skills-view.js";

const skills = {
  builtins: ["init", "verify"],
  workspace: [
    { name: "ship", description: "Ship it" },
    { name: "plain", description: "" },
  ],
  overrides: { "*": "off", verify: "on", ship: "on", plain: "off" },
};

const agents = {
  agents: [
    { name: "orchestrator", model: null, skills: ["b", "caveman", "a"], core: ["caveman"] },
    { name: "coder", model: "opus", skills: ["x", "y"], core: ["y"] },
  ],
  allSkills: ["a", "b", "caveman", "x", "y", "z"],
};

void test("session lists: built-ins without a description, workspace with '— text', the empty flag", () => {
  const l = sessionLists(skills);
  assert.deepEqual(l.builtins.rows, [
    { name: "init", description: "", descText: null },
    { name: "verify", description: "", descText: null },
  ]);
  assert.deepEqual(l.workspace.rows, [
    { name: "ship", description: "Ship it", descText: "— Ship it" },
    { name: "plain", description: "", descText: null },
  ]);
  assert.equal(l.builtins.empty, false);
  assert.equal(sessionLists({ builtins: [], workspace: [], overrides: {} }).workspace.empty, true);
});

void test("the first draft ticks only the rows whose override is 'on'; toggle flips one in a new draft", () => {
  const l = sessionLists(skills);
  const d = firstDraft(l.workspace, skills.overrides);
  assert.deepEqual(d, { ship: true, plain: false });
  assert.deepEqual(firstDraft(l.builtins, skills.overrides), { init: false, verify: true });
  const t = toggle(d, "plain");
  assert.deepEqual(t, { ship: true, plain: true });
  assert.deepEqual(d, { ship: true, plain: false });
});

void test("overrides to save: '*' off first, built-ins then workspace, workspace wins a shared name", () => {
  const o = sessionOverrides({ init: true, dup: true }, { ship: false, dup: false });
  assert.deepEqual(Object.entries(o), [
    ["*", "off"],
    ["init", "on"],
    ["dup", "off"],
    ["ship", "off"],
  ]);
});

void test("agent blocks: head with and without the model, core first (stable), the rest and its label", () => {
  const [orch, coder] = agentBlocks(agents);
  assert.equal(orch?.head, "orchestrator — 3");
  assert.equal(coder?.head, "coder · opus — 2");
  assert.deepEqual(orch?.current, [
    { skill: "caveman", core: true },
    { skill: "b", core: false },
    { skill: "a", core: false },
  ]);
  assert.deepEqual(orch?.rest, ["x", "y", "z"]);
  assert.equal(orch?.restLabel, "+ add a skill (3)");
  const full = agentBlocks({
    agents: [{ name: "n", model: null, skills: ["a"], core: [] }],
    allSkills: ["a"],
  });
  assert.equal(full[0]?.restLabel, null);
  assert.deepEqual(full[0]?.rest, []);
});

void test("the first agent draft ticks the current skills, not the rest", () => {
  assert.deepEqual(agentFirstDraft(agents)["coder"], {
    y: true,
    x: true,
    a: false,
    b: false,
    caveman: false,
    z: false,
  });
});

void test("a core skill cannot be toggled: the same draft comes back", () => {
  const d = agentFirstDraft(agents);
  assert.equal(toggleAgentSkill(d, agents, "coder", "y"), d);
  assert.equal(d["coder"]?.["y"], true);
  const t = toggleAgentSkill(d, agents, "coder", "x");
  assert.equal(t["coder"]?.["x"], false);
  assert.equal(d["coder"]?.["x"], true);
});

void test("changes: only ticks that differ from the loaded state, in agent then row order", () => {
  let d = agentFirstDraft(agents);
  d = toggleAgentSkill(d, agents, "coder", "z");
  d = toggleAgentSkill(d, agents, "coder", "x");
  d = toggleAgentSkill(d, agents, "orchestrator", "x");
  d = toggleAgentSkill(d, agents, "orchestrator", "b");
  d = toggleAgentSkill(d, agents, "orchestrator", "x"); // back: no change
  assert.deepEqual(agentSkillChanges(agents, d), [
    { agent: "orchestrator", skill: "b", on: false },
    { agent: "coder", skill: "x", on: false },
    { agent: "coder", skill: "z", on: true },
  ]);
  assert.deepEqual(agentSkillChanges(agents, agentFirstDraft(agents)), []);
});

void test("save outcome: failed request, first error text, saved agents, close", () => {
  /** @param {unknown} data */
  const ok = (data) => /** @type {const} */ ({ ok: true, data });
  assert.deepEqual(saveOutcome([ok({ ok: true }), { ok: false }], 1), {
    kind: "error",
    text: SKILLS_SAVE_FAILED,
  });
  assert.deepEqual(saveOutcome([ok({ ok: true }), ok({ error: "a / b: nope" })], 1), {
    kind: "error",
    text: "a / b: nope",
  });
  assert.deepEqual(saveOutcome([ok({ error: "first" }), ok({ error: "second" })], 1), {
    kind: "error",
    text: "first",
  });
  assert.deepEqual(saveOutcome([ok({ ok: true }), ok({ ok: true })], 2), {
    kind: "saved-agents",
    text: "✓ Saved 2 agent-skill change(s) — stop and start this project in the hub to load them.",
    color: "#6c6",
  });
  assert.deepEqual(saveOutcome([ok({ ok: true })], 0), { kind: "close" });
});

void test("answer guards: a body without the lists is refused (the load failure text shows)", () => {
  assert.equal(isSkillsAnswer(skills), true);
  assert.equal(isSkillsAnswer({ error: "x" }), false);
  assert.equal(isSkillsAnswer({ workspace: [], overrides: {} }), false);
  assert.equal(isSkillsAnswer(null), false);
  assert.equal(isAgentSkillsAnswer(agents), true);
  assert.equal(isAgentSkillsAnswer({ agents: [] }), false);
});

void test("Save is blocked while the lists load or after a failed load", () => {
  assert.equal(canSaveSkills("loading", false), false);
  assert.equal(canSaveSkills("failed", false), false);
});

void test("Save is allowed once both lists loaded and the drafts were made from them", () => {
  assert.equal(canSaveSkills(sessionLists(skills), false), true);
});

void test("Save is blocked after a wizard save until /api/skills was loaded again", () => {
  assert.equal(canSaveSkills("after-setup", false), false);
});

void test("Save is blocked while a save runs: one save at a time", () => {
  assert.equal(canSaveSkills(sessionLists(skills), true), false);
});
