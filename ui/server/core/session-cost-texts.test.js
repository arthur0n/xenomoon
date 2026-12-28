// The owner's rule on money, held in the texts a session receives: an external tool (Codex, Hermes) is
// switched on at setup and a call asks nothing, so no text calls it a consent prompt, a billed or a
// metered run. The paid alert is separate: `policy.spendPatterns`, the project's own paid commands.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
const { getCodexBlock, getEconomicsBlock } = await import("./config.js");

const ROOT = path.join(import.meta.dirname, "..", "..", "..");
const OLD_STORY = [
  /IS the (user's |human's )?consent/i,
  /billed review/i,
  /METERED billing/i,
  /priciest/i,
  /marginal[- ](free|cost)/i,
  /gated \(allow\/deny\)/i,
  /Each dispatch is gated/i,
  /CODEX_COST_DOCTRINE/,
  /human-gated like any Hermes/i,
  /the tool's prompt/i,
];
// Only for the built blocks: a whole file may name a "metered API" where it means the real paid alert.
const BUILT_BLOCK_OLD_STORY = [...OLD_STORY, /metered/i];
const FILES = [
  "plugin/agents/debrief.md",
  "ui/codex-block.md",
  "ui/hermes-block.md",
  "ui/orchestrator-spine.md",
  ...readdirSync(path.join(ROOT, "domains"))
    .map((name) => `domains/${name}/orchestrator.md`)
    .filter((file) => existsSync(path.join(ROOT, file))),
  "ui/server/mcp-tools/codex-tool.js",
  "ui/server/mcp-tools/hermes-tool.js",
];

const saved = { codex: process.env.CODEX_ENABLED, hermes: process.env.HERMES_ENABLED };
/** @param {string} name @param {string | undefined} value */
function setEnv(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
afterEach(() => {
  setEnv("CODEX_ENABLED", saved.codex);
  setEnv("HERMES_ENABLED", saved.hermes);
});

/** A phrase may be wrapped over two lines, so the text is read with its white space collapsed.
 * @param {string} name @param {string} text @param {RegExp[]} [patterns] */
function assertNoOldStory(name, text, patterns = OLD_STORY) {
  const flat = text.replace(/\s+/g, " ");
  const hits = patterns.filter((pattern) => pattern.test(flat)).map(String);
  assert.deepEqual(hits, [], `${name} tells a cost or consent story for an external tool`);
}

for (const on of ["true", "false"]) {
  test(`Codex and Hermes enabled=${on}: the built blocks announce no cost and no consent`, () => {
    process.env.CODEX_ENABLED = on;
    process.env.HERMES_ENABLED = on;
    const economics = getEconomicsBlock();
    assertNoOldStory("the economics block", economics, BUILT_BLOCK_OLD_STORY);
    assertNoOldStory("the Codex block", getCodexBlock(), BUILT_BLOCK_OLD_STORY);
    assert.ok(economics.includes("policy.spendPatterns"), "the paid alert is named");
    // Only an external tool's row says it: with both off there is no such row.
    assert.equal(economics.includes("asks nothing"), on === "true");
  });
}

for (const file of FILES) {
  test(`${file} announces no cost and no consent for an external tool`, () => {
    assertNoOldStory(file, readFileSync(path.join(ROOT, file), "utf8"));
  });
}
