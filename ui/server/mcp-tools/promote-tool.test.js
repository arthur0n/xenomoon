// promote tool (#76): kind \`library\` is refused at filing with the #147 sentence, and nothing is
// filed; GAME_DIR is a temp dir, never a real project.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-promote-tool-"));
process.env.GAME_DIR = scratch;
const { makePromoteTool } = await import("./promote-tool.js");
const { LIBRARY_NOT_PROMOTED } = await import("../features/promotions/promote-run.js");

test("kind library is refused with the #147 sentence; nothing is filed or sent", async () => {
  /** @type {unknown[]} */
  const sent = [];
  const tool = makePromoteTool((m) => sent.push(m));
  const input = { kind: "library", name: "findings/x.md", _by: undefined, reason: undefined };
  const r = await tool.handler(/** @type {any} */ (input), {});
  assert.deepEqual(r.content, [
    { type: "text", text: `promote REJECTED: ${LIBRARY_NOT_PROMOTED}` },
  ]);
  assert.deepEqual(sent, []);
  assert.ok(!existsSync(path.join(scratch, ".xenomoon", "promotions.json")));
});
