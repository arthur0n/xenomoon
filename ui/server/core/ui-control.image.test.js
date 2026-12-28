// #306: the image-read (screenshot) permission card. Other (the owner's words) is a no, and the
// agent gets the words with the refusal, like every other card since #288.
import { test } from "node:test";
import assert from "node:assert/strict";
import { testTempDir } from "../../lib/test-temp-dir.js";

process.env.GAME_DIR = testTempDir("xeno-imageread-");
const { preToolGate, SCREENSHOT_STUB } = await import("./ui-control.js");

const INPUT = { file_path: "x.png" };

/** @param {unknown} reply */
function gate(reply) {
  return preToolGate({
    session: {},
    waitFor: /** @type {any} */ (async () => reply),
    log: () => {},
    toolName: "Read",
    input: INPUT,
    agent: "main",
  });
}

test("Other with words: a refusal that carries the owner's words", async () => {
  const r = await gate({ allow: false, values: { words: "look at the log instead" } });
  assert.equal(r?.behavior, "deny");
  const message = /** @type {{ message: string }} */ (r).message;
  assert.ok(message.startsWith(SCREENSHOT_STUB));
  assert.match(message, /The owner answered Other: nothing is approved/);
  assert.match(message, /look at the log instead/);
});

test("Other never approves, even sent with allow", async () => {
  const r = await gate({ allow: true, values: { words: "no, use the numbers" } });
  assert.equal(r?.behavior, "deny");
});

test("a plain No is the stub alone; a yes allows", async () => {
  assert.deepEqual(await gate({ allow: false }), { behavior: "deny", message: SCREENSHOT_STUB });
  assert.deepEqual(await gate({ allow: true }), { behavior: "allow", updatedInput: INPUT });
});
