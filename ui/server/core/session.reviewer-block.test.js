// #272: with Codex switched off, the orchestrator is told the Claude reviewer takes its place (the
// block and the economics row); with Codex on, neither appears and nothing else changes.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
const { orchestratorAppend } = await import("./session.js");
const { getEconomicsBlock } = await import("./config.js");

const BLOCK = "## Claude reviewer · Codex is off";
const saved = process.env.CODEX_ENABLED;
afterEach(() => {
  if (saved === undefined) delete process.env.CODEX_ENABLED;
  else process.env.CODEX_ENABLED = saved;
});

test("Codex off: the prompt carries the Claude reviewer block and its economics row", () => {
  process.env.CODEX_ENABLED = "false";
  assert.ok(orchestratorAppend(false).includes(BLOCK), "the prompt carries the block");
  assert.match(getEconomicsBlock(), /\| Claude reviewer \(Codex is off\) \|/);
  assert.doesNotMatch(getEconomicsBlock(), /\| Codex review \|/);
});

test("Codex on: no Claude reviewer block and no Claude reviewer row", () => {
  process.env.CODEX_ENABLED = "true";
  assert.ok(!orchestratorAppend(false).includes(BLOCK), "no block with Codex on");
  assert.doesNotMatch(getEconomicsBlock(), /Claude reviewer/);
  assert.match(getEconomicsBlock(), /\| Codex review \|/);
});
