// lint-agent-text: an agent text that orders an action the agent's tools or a hook refuse is found
// with its line; the same text for an agent that can do it, a pointer and a prohibition pass.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findRawLabels, findSkillLoads, findFileWrites } from "./lint-agent-text.js";

const lines = (/** @type {{ line: number }[]} */ hits) => hits.map((h) => h.line);

test("an order to load a skill the agent cannot load is found, with its name and line", () => {
  const agent = { tools: ["Bash", "Read"], skills: ["tasks-mcp"] };
  const body = [
    "1. **Conventions — load the `domain-conventions` skill.** More.",
    "2. If the pack ships a",
    "   `lane-rules` skill, load it: it says more.",
    "3. Invoke the skill `xenomoon:grill`.",
    "4. Load the",
    "   `far-method` skill.",
  ].join("\n");
  assert.deepEqual(
    findSkillLoads(body, agent).map((h) => [h.line, h.what]),
    [
      [1, "domain-conventions"],
      [3, "lane-rules"],
      [4, "grill"],
      [5, "far-method"],
    ],
  );
});

test("a skill load passes with the Skill tool or a preload; a pointer, a mention and a ban pass", () => {
  const body = "Load the `grill` skill and follow it.";
  assert.deepEqual(findSkillLoads(body, { tools: ["Skill"], skills: [] }), []);
  assert.deepEqual(findSkillLoads(body, { tools: ["Read"], skills: ["grill"] }), []);
  const fine = [
    "Read `plugin/skills/grill/SKILL.md`. The `grill` skill is the method.",
    "Never load the `grill` skill. Do not load the `grill` skill.",
    "Load the `config` file.",
  ].join("\n");
  assert.deepEqual(findSkillLoads(fine, { tools: ["Read"], skills: [] }), []);
});

test("an order to write a file is found when the agent has neither Write nor Edit", () => {
  const text = [
    "Your last action is to **Write your full report** to the handoff path.",
    "Write the report to disk.",
    "Last: write the full report to",
    "`.xenomoon/handoffs/<slug>.md` with the gate line first.",
    "Create the file `design/<slug>.md`.",
    "Write a report file.",
    "Save the draft to `.xenomoon/handoffs/x.mjs`.",
  ].join("\n");
  assert.deepEqual(lines(findFileWrites(text, { tools: ["Bash", "Read"] })), [1, 2, 3, 5, 6, 7]);
});

test("a file write passes with Write or Edit; a record, a report line and a ban pass", () => {
  const text = "Write the full report to `.xenomoon/handoffs/<slug>.md`.";
  assert.deepEqual(findFileWrites(text, { tools: ["Write"] }), []);
  assert.deepEqual(findFileWrites(text, { tools: ["Edit"] }), []);
  const fine = [
    "Write it with `issuekit record <N> --kind screening --from-file <json|->`.",
    "Write in your report what you did. Return the report as your final message.",
    "Never write the report to disk. Do not write a report file.",
    "The orchestrator writes the report to `x/y.md`.",
    "Save the evidence outside the folder first (in your report).",
  ].join("\n");
  assert.deepEqual(findFileWrites(fine, { tools: ["Bash"] }), []);
});

test("a raw gh label command is found, over a line break too", () => {
  const text = [
    "Run `gh issue edit <N> --add-label qa:pass`.",
    "rtk gh issue edit 4 -R o/r \\",
    "  --remove-label qa:blocked",
    "`gh label create design`",
  ].join("\n");
  assert.deepEqual(lines(findRawLabels(text)), [1, 2, 4]);
});

test("the issuekit label verb and a ban on raw issue writes pass", () => {
  const text = [
    "`issuekit patch <N> --add-label design`",
    "A raw `gh issue edit` is refused: use `issuekit patch <N> --add-label x`.",
    "Never run `gh label create x`.",
  ].join("\n");
  assert.deepEqual(findRawLabels(text), []);
});
