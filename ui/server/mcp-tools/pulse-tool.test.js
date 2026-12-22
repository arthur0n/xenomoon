// Pulse propose_check (#230): the question it files passes the one card check: a why and what
// approve and reject each do. Without them it is refused naming the missing part, nothing filed.
// GAME_DIR is one temp project set before the dynamic imports; the handler is called directly.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-pulsetool-"));
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});
process.env.GAME_DIR = scratch;
const { makePulseTool } = await import("./pulse-tool.js");
const store = await import("../features/tasks/tasks-store.js");
const { contextRefusal } = await import("../../lib/card-context.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

const FULL = {
  op: "propose_check",
  proposal: "flag release tags never pushed",
  why: "A release tag left on one machine is missed by every check today.",
  approve: "A builder adds the check to the sweep code.",
  reject: "The sweep stays as it is; the gap stays unreported.",
};

/** One propose_check call. @param {Record<string, unknown>} over */
async function propose(over) {
  /** @type {unknown[]} */
  const sent = [];
  const tool = makePulseTool((m) => void sent.push(m));
  const r = /** @type {{ content: { text: string }[], isError?: boolean }} */ (
    await tool.handler(/** @type {any} */ ({ ...FULL, ...over }), {})
  );
  return { r, text: r.content[0]?.text ?? "", sent };
}

test("propose_check without why, or without what approve or reject does, is refused naming it; nothing filed", async () => {
  const cases = [
    { over: { why: undefined }, part: /no "why"/ },
    { over: { approve: undefined }, part: /"meaning" .* for "approve"/ },
    { over: { reject: " " }, part: /"meaning" .* for "reject"/ },
  ];
  for (const { over, part } of cases) {
    const { r, text, sent } = await propose(over);
    assert.equal(r.isError, true, JSON.stringify(over));
    assert.match(text, /^propose_check refused: card refused:/);
    assert.match(text, part);
    assert.deepEqual(sent, []);
  }
  assert.deepEqual(store.readTasks(), []);
});

test("propose_check with all parts files a card that passes the card check", async () => {
  const { r, sent } = await propose({});
  assert.notEqual(r.isError, true);
  assert.equal(sent.length, 1);
  const [t] = store.readTasks();
  assert.ok(t);
  assert.equal(t.title, `Add a Pulse check: ${FULL.proposal}`);
  assert.equal(t.why, FULL.why);
  assert.deepEqual(t.options, [
    { label: "approve", meaning: FULL.approve },
    { label: "reject", meaning: FULL.reject },
  ]);
  assert.equal(contextRefusal({ about: t.title, why: t.why, options: t.options }), undefined);
});
