// getBranchModelBlock (#124): the session's branch & merge block is built from the
// waysOfWorking block through ui/lib/ways-of-working.js; with none it says to ask first.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// config.js resolves PROJECT_DIR at import: point it at a throwaway project first.
const project = mkdtempSync(path.join(tmpdir(), "xm-branch-block-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { getBranchModelBlock } = await import("./config.js");
const { sessionText, writeWaysOfWorking } = await import("../../lib/ways-of-working.js");

const HEAD = "## Branch & merge doctrine\n\n";
/** @param {string} block */
const noOldWords = (block) => {
  assert.doesNotMatch(block, /trunk|pr-main|staged|promot|branch-model|Model \*\*/);
};

test("no recorded way: the block is not empty and says to ask the setup questions", () => {
  const block = getBranchModelBlock();
  assert.ok(block.startsWith(HEAD + sessionText(null) + "\n\n"));
  assert.match(block, /ask tool's setup questions/);
  assert.match(block, /`\.xenomoon\/settings\.json` under `waysOfWorking`/);
  noOldWords(block);
});

test("an invalid block reads as no recorded way", () => {
  mkdirSync(path.join(project, ".xenomoon"), { recursive: true });
  writeFileSync(
    path.join(project, ".xenomoon", "settings.json"),
    JSON.stringify({ waysOfWorking: { way: "trunk", main: "main", goLive: "ci" } }),
  );
  assert.ok(getBranchModelBlock().startsWith(HEAD + sessionText(null) + "\n\n"));
});

for (const ways of [
  { way: "push-to-main", main: "main", goLive: "none" },
  { way: "pr-into-main", main: "release", goLive: "ci" },
  { way: "pr-into-develop", main: "main", develop: "dev", goLive: "ci" },
]) {
  test(`way ${ways.way}: the block carries that way's session text`, () => {
    assert.ok(writeWaysOfWorking(project, ways));
    const block = getBranchModelBlock();
    assert.ok(block.startsWith(HEAD + sessionText(/** @type {any} */ (ways)) + "\n\n"));
    assert.notEqual(sessionText(/** @type {any} */ (ways)), sessionText(null));
    noOldWords(block);
  });
}
