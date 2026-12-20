// Pure tests of the Settings window's section list (settings-sections.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { FIRST_SECTION, SECTIONS, sectionAfterKey } from "./settings-sections.js";

void test("the four sections in order, the window opens on External agents", () => {
  assert.deepEqual(
    SECTIONS.map((s) => s.label),
    ["External agents", "Skills", "Tokens", "Orchestrator"],
  );
  assert.equal(FIRST_SECTION, "agents");
});

void test("ArrowDown and ArrowUp step and wrap; Home and End jump; other keys do nothing", () => {
  assert.equal(sectionAfterKey("agents", "ArrowDown"), "skills");
  assert.equal(sectionAfterKey("tokens", "ArrowDown"), "orchestrator");
  assert.equal(sectionAfterKey("orchestrator", "ArrowDown"), "agents");
  assert.equal(sectionAfterKey("agents", "ArrowUp"), "orchestrator");
  assert.equal(sectionAfterKey("skills", "ArrowUp"), "agents");
  assert.equal(sectionAfterKey("skills", "Home"), "agents");
  assert.equal(sectionAfterKey("agents", "End"), "orchestrator");
  assert.equal(sectionAfterKey("agents", "Enter"), null);
  assert.equal(sectionAfterKey("agents", "ArrowRight"), null);
});
