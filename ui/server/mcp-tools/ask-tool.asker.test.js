// The ask tool remembers its session (#156): a question filed through makeAskTool(send, log, key)
// is stored with `askedBy` = key, so its answer goes back to that session.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-askasker-"));
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});
process.env.GAME_DIR = scratch;
const { makeAskTool } = await import("./ask-tool.js");
const { ASK_WHY } = await import("../features/tasks/question-test-support.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  writeFileSync(path.join(scratch, ".issuekit.json"), JSON.stringify({ repo: "acme/app" }));
});

/** The stored board. @returns {Array<Record<string, unknown>>} */
const stored = () => {
  const parsed = /** @type {unknown} */ (
    JSON.parse(readFileSync(path.join(scratch, ".xenomoon", "tasks.json"), "utf8"))
  );
  return /** @type {Array<Record<string, unknown>>} */ (parsed);
};

/** @param {string | undefined} key @param {Record<string, unknown>} input */
async function ask(key, input) {
  const tool = makeAskTool(() => {}, /** @type {any} */ (() => {}), key);
  const r = await tool.handler(
    /** @type {any} */ ({
      question: undefined,
      recommendation: undefined,
      defaultAction: undefined,
      options: undefined,
      issue: undefined,
      _by: undefined,
      ...input,
    }),
    {},
  );
  assert.notEqual(/** @type {{ isError?: boolean }} */ (r).isError, true, JSON.stringify(r));
}

test("B3: a free question asked through makeAskTool(send, log, 'k1') is stored with askedBy k1", async () => {
  await ask("k1", { question: "Which colour?", why: ASK_WHY, recommendation: "blue" });
  assert.equal(stored()[0]?.askedBy, "k1");
});

test("B3: a preset question asked through the tool with a key is stored with askedBy k1", async () => {
  await ask("k1", { kind: "how-far", issue: 7 });
  const q = stored().find((t) => t.kind === "question");
  assert.equal(q?.preset, "how-far");
  assert.equal(q?.askedBy, "k1");
});

test("B3: a tool built with no key stores no askedBy field", async () => {
  await ask(undefined, { question: "Which colour?", why: ASK_WHY, recommendation: "blue" });
  const q = stored()[0];
  assert.ok(q);
  assert.equal("askedBy" in q, false);
});
