// #112 R11d: an open wait card (the board question the owner must answer before an issue leaves
// Waiting for the owner) counts as an open chat card, so the ask tool opens no second card beside it.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-askwait-");
process.env.GAME_DIR = scratch;
const { makeAskTool } = await import("./ask-tool.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  writeFileSync(path.join(scratch, ".issuekit.json"), JSON.stringify({ repo: "acme/app" }));
});

/** @param {unknown} r */
const textOf = (r) => /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";
/** @param {unknown} r */
const isError = (r) => /** @type {{ isError?: boolean }} */ (r).isError === true;

/** A board with one wait card of #84 in `status`, asked by session `askedBy` when given.
 * @param {string} status @param {string} [askedBy] */
function waitCard(status, askedBy) {
  const now = new Date().toISOString();
  const t = { id: "w1", title: "#84 is waiting for the owner. Where does it go next?", owner: "user", status, kind: "question", options: ["build", "design"], issue: 84, wait: true, created: now, ...(askedBy ? { askedBy } : {}) }; // prettier-ignore
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify([t]));
}

/** @param {Record<string, unknown>} input @param {string} [session] the asking session's SDK id */
async function ask(input, session) {
  /** @type {unknown[]} */
  const sent = [];
  const tool = makeAskTool((m) => void sent.push(m), /** @type {any} */ (() => {}), session);
  const r = await tool.handler(/** @type {any} */ ({ _by: undefined, ...input }), {});
  return { r, sent };
}

test("one card (R11d): an open wait card blocks a chat question; nothing is sent", async () => {
  waitCard("pending");
  const { r, sent } = await ask({ kind: "develop" });
  assert.equal(isError(r), true);
  assert.match(
    textOf(r),
    /^ask refused: one question at a time in the chat: w1 \("wait"\) is still open/,
  );
  assert.deepEqual(sent, []);
});

test("#327: session B's open card does not block a question of session A; it still blocks B's", async () => {
  waitCard("pending", "B");
  const a = await ask({ kind: "how-far", issue: 84 }, "A");
  assert.equal(isError(a.r), false, textOf(a.r));
  waitCard("pending", "B");
  const b = await ask({ kind: "how-far", issue: 84 }, "B");
  assert.match(textOf(b.r), /^ask refused: one question at a time in the chat: w1/);
});

test("#327: the setup questions are one per project: B's open setup card blocks A's setup question", async () => {
  const now = new Date().toISOString();
  const t = { id: "s1", title: "Which branch?", owner: "user", status: "pending", kind: "question", preset: "branches", askedBy: "B", created: now }; // prettier-ignore
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify([t]));
  const { r } = await ask({ kind: "develop" }, "A");
  assert.match(textOf(r), /^ask refused: one question at a time in the chat: s1 \("branches"\)/);
});

test("one card (R11d): a closed wait card does not block", async () => {
  waitCard("done");
  const { r } = await ask({ kind: "develop" });
  assert.equal(isError(r), false, textOf(r));
});
