// #288: Kimi's permission card. Other (the owner's words) is a no that saves nothing: it picks
// only reject_once, else cancels; never the reject_always fallback a plain No may take.
import { test } from "node:test";
import assert from "node:assert/strict";
import { testTempDir } from "../../lib/test-temp-dir.js";

process.env.GAME_DIR = testTempDir("xeno-kimiperm-");
const { permissionOutcome } = await import("./kimi-tool.js");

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

test("a plain No keeps its fallback; a yes allows", () => {
  assert.deepEqual(permissionOutcome(ALWAYS_ONLY, { allow: false }), { outcome: { outcome: "selected", optionId: "ra" } }); // prettier-ignore
  assert.deepEqual(permissionOutcome(BOTH, { allow: true }), { outcome: { outcome: "selected", optionId: "ao" } }); // prettier-ignore
});
