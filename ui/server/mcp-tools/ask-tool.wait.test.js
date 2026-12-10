// #112 R11d: an open wait card (the board question the owner must answer before an issue leaves
// Waiting for the owner) counts as an open chat card, so the ask tool opens no second card beside it.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-askwait-"));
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

/** A board with one wait card of #84 in `status`. @param {string} status */
function waitCard(status) {
  const now = new Date().toISOString();
  const t = { id: "w1", title: "#84 is waiting for the owner. Where does it go next?", owner: "user", status, kind: "question", options: ["build", "design"], issue: 84, wait: true, created: now }; // prettier-ignore
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify([t]));
}

/** @param {Record<string, unknown>} input */
async function ask(input) {
  /** @type {unknown[]} */
  const sent = [];
  const tool = makeAskTool((m) => void sent.push(m), /** @type {any} */ (() => {}));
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

test("one card (R11d): a closed wait card does not block", async () => {
  waitCard("done");
  const { r } = await ask({ kind: "develop" });
  assert.equal(isError(r), false, textOf(r));
});
