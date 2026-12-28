// #288: Kimi's permission card. Other (the owner's words) is a no that saves nothing: it picks
// only reject_once, else cancels; never the reject_always fallback a plain No may take.
import { test } from "node:test";
import assert from "node:assert/strict";
import { testTempDir } from "../../lib/test-temp-dir.js";

process.env.GAME_DIR = testTempDir("xeno-kimiperm-");
const { permissionOutcome, answerPermission } = await import("./kimi-tool.js");

const BOTH = [
  { optionId: "ro", kind: "reject_once" },
  { optionId: "ra", kind: "reject_always" },
  { optionId: "ao", kind: "allow_once" },
];
const ALWAYS_ONLY = [
  { optionId: "ra", kind: "reject_always" },
  { optionId: "ao", kind: "allow_once" },
];
const OTHER = { allow: false, values: { words: "use the other folder" } };

test("Other picks reject_once, and cancels when only reject_always is offered", () => {
  assert.deepEqual(permissionOutcome(BOTH, OTHER), { outcome: { outcome: "selected", optionId: "ro" } }); // prettier-ignore
  assert.deepEqual(permissionOutcome(ALWAYS_ONLY, OTHER), { outcome: { outcome: "cancelled" } });
});

test("Other is never a yes, even sent with allow", () => {
  const r = permissionOutcome(BOTH, { ...OTHER, allow: true, always: true });
  assert.deepEqual(r, { outcome: { outcome: "selected", optionId: "ro" } });
});

// #306: Kimi's ACP reply has no text field, so Other's words go to the main agent as one turn.
const PARAMS = { toolCall: { title: "write a.js", kind: "edit" }, options: BOTH };
/** @param {import("../../lib/types.js").Reply} reply @param {boolean} [readOnly] */
async function answer(reply, readOnly = false) {
  /** @type {unknown[]} */
  const pushed = [];
  /** @type {import("../../lib/types.js").WaitFor} */
  const waitFor = async () => reply;
  const out = await answerPermission(PARAMS, waitFor, readOnly, (m) => pushed.push(m), "k1");
  return { out, pushed };
}
/** @param {unknown} m @returns {string} */
const pushedText = (m) =>
  /** @type {{ message: { content: { text: string }[] } }} */ (m).message.content[0]?.text ?? "";

test("Other with words: the main agent gets one turn with the words, Kimi gets reject_once", async () => {
  const { out, pushed } = await answer(OTHER);
  assert.deepEqual(out, { outcome: { outcome: "selected", optionId: "ro" } });
  assert.equal(pushed.length, 1);
  const text = pushedText(pushed[0]);
  assert.match(text, /The owner answered Other: nothing is approved/);
  assert.match(text, /use the other folder/);
  assert.match(text, /k1/);
  assert.match(text, /write a\.js/);
});

test("Other with words still refuses Kimi when push throws or is missing", async () => {
  /** @type {import("../../lib/types.js").WaitFor} */
  const waitFor = async () => OTHER;
  const ro = { outcome: { outcome: "selected", optionId: "ro" } };
  const throwing = () => {
    throw new Error("session gone");
  };
  assert.deepEqual(await answerPermission(PARAMS, waitFor, false, throwing, "k1"), ro);
  const missing = /** @type {(m: unknown) => void} */ (/** @type {unknown} */ (undefined));
  assert.deepEqual(await answerPermission(PARAMS, waitFor, false, missing, "k1"), ro);
});

test("a plain No, a yes, and a read-only auto-deny push nothing", async () => {
  assert.equal((await answer({ allow: false })).pushed.length, 0);
  assert.equal((await answer({ allow: true })).pushed.length, 0);
  assert.equal((await answer(OTHER, true)).pushed.length, 0);
});

test("a plain No keeps its fallback; a yes allows", () => {
  assert.deepEqual(permissionOutcome(ALWAYS_ONLY, { allow: false }), { outcome: { outcome: "selected", optionId: "ra" } }); // prettier-ignore
  assert.deepEqual(permissionOutcome(BOTH, { allow: true }), { outcome: { outcome: "selected", optionId: "ao" } }); // prettier-ignore
});
