// Test support for the design tool tests (#113, #111), not a test file itself: result readers,
// a fixed Design, fixed findings, and an issue moved to Design (and attacked) with the real tasks
// tool. Import it with `await import` AFTER setting GAME_DIR to a temp dir.
import assert from "node:assert/strict";
import { makeTaskTool } from "./task-tool.js";
import { writeFlowRecord } from "../features/tasks/tasks-store.js";
import { approve, checkDesign, saveAttack } from "../features/tasks/design-record.js";

/** First text block of a tool result. @param {unknown} r @returns {string} */
export function textOf(r) {
  return /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";
}
/** @param {unknown} r @returns {boolean} */
export function isError(r) {
  return /** @type {{ isError?: boolean }} */ (r).isError === true;
}

/** Move an issue with the real tasks tool, asserting no refusal.
 * @param {number} issue @param {string} [to] */
export async function moveTo(issue, to) {
  const t = makeTaskTool(() => undefined);
  const r = await t.handler(/** @type {any} */ ({ op: "flow", issue, to, _by: "main" }), {});
  assert.ok(!isError(r), textOf(r));
}

export const LINES = {
  ui: "no change",
  api: "no change",
  server: "one function",
  db: "no change",
  external: "no change",
  deploy: "no change",
  test: "unit tests",
  notDelivered: "none",
};
export const SLICES = [
  { title: "First", text: "do one" },
  { title: "Second", text: "do two" },
];

/** An issue at Design. @param {number} issue */
export async function atDesign(issue) {
  await moveTo(issue);
  await moveTo(issue, "direction");
  await moveTo(issue, "contract");
  await moveTo(issue, "design");
}

/** An issue at Design with an approved Design and a saved attack.
 * @param {number} issue @param {{ id: string, severity: "P0" | "P1" | "P2" | "P3", text: string }[]} findings */
export async function attacked(issue, findings) {
  await atDesign(issue);
  const checked = checkDesign({ lines: LINES, slices: SLICES });
  assert.ok(checked.design, checked.error);
  const design = checked.design;
  const a = writeFlowRecord(issue, (f) =>
    approve(f, design, { slices: { 1: "approve", 2: "approve" } }, "2026-11-28T10:00:00Z"),
  );
  assert.ok("state" in a, "error" in a ? a.error : "");
  const s = writeFlowRecord(issue, (f) =>
    saveAttack(f, /** @type {any} */ (findings), "2026-11-28T10:05:00Z"),
  );
  assert.ok("state" in s, "error" in s ? s.error : "");
}

export const FINDINGS = [
  { id: "F1", severity: /** @type {const} */ ("P0"), text: "orig one" },
  { id: "F2", severity: /** @type {const} */ ("P1"), text: "orig two" },
  { id: "F3", severity: /** @type {const} */ ("P2"), text: "orig three" },
  { id: "F4", severity: /** @type {const} */ ("P3"), text: "orig four" },
];
/** The MCP request extra the CLI sends with a tools/call: the call's tool_use id under `_meta`
 * (session-permissions.js reads it). @param {string} id */
export const toolUseExtra = (id) => ({ _meta: { "claudecode/toolUseId": id } });

/** What canUseTool does for an allowed form or design call before its handler runs: store the
 * caller's label under the call's tool_use id. Returns the extra to pass to the handler.
 * @param {import("../core/session-permissions.js").CallerQueue} callers @param {string} toolName
 * @param {string} agent @param {string} id */
export function dispatched(callers, toolName, agent, id) {
  callers.push(toolName, agent, id);
  return toolUseExtra(id);
}

/** @param {string} id */
export const say = (id) => ({ id, wrong: `w${id}`, happens: `h${id}`, suggests: `s${id}` });
