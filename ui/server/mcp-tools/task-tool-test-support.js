// Test support for the task tool tests, not a test file itself: the tool built with a capturing
// `send`, the result reader and the argument filler. Import it with `await import` AFTER setting
// GAME_DIR to a temp dir.
import assert from "node:assert/strict";
import { makeTaskTool } from "./task-tool.js";
import { writeFlowRecord } from "../features/tasks/tasks-store.js";
import { approve, checkDesign, saveAttack } from "../features/tasks/design-record.js";
import { REFUSAL } from "../features/tasks/flow-task.js";

/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("../../lib/types.js").Task} Task */

/** Build the tool with a capturing send. */
export function makeTool() {
  /** @type {OutMsg[]} */
  const sent = [];
  const t = makeTaskTool((m) => void sent.push(m));
  /** The task list carried by the latest broadcast. @returns {Task[]} */
  const lastTasks = () => {
    const last = /** @type {{ tasks?: Task[] } | undefined} */ (sent.at(-1));
    return last?.tasks ?? [];
  };
  return { t, sent, lastTasks };
}

/** First text block of a tool result. @param {unknown} r @returns {string} */
export function textOf(r) {
  return /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";
}

/** Fill the optional keys the SDK's InferShape keeps required (as `| undefined`).
 * @param {{ op: "add" | "update" | "remove" | "complete_open" | "objective" | "flow" | "next" | "pause" | "continue", title?: string,
 *   owner?: "agent" | "user", note?: string, id?: string,
 *   status?: "pending" | "in_progress" | "done", _by?: string, _agentId?: string, issue?: string | number,
 *   to?: (typeof import("../features/tasks/flow-machine.js").FLOW_IDS)[number], slice?: number,
 *   waitsFor?: string | number, confirmed?: boolean, why?: string, repo?: string, persistent?: boolean,
 *   nextIssue?: { change: string, repo?: string, state?: "to do" | "already changed" } }} input */
export function args(input) {
  return {
    title: undefined,
    owner: undefined,
    note: undefined,
    tasks: undefined,
    id: undefined,
    status: undefined,
    _by: undefined,
    _agentId: undefined,
    issue: undefined,
    to: undefined,
    slice: undefined,
    red: undefined,
    package: undefined,
    adopt: undefined,
    accept: undefined,
    records: undefined,
    repo: undefined,
    tag: undefined,
    waitsFor: undefined,
    confirmed: undefined,
    why: undefined,
    route: undefined,
    request: undefined,
    nextIssue: undefined,
    persistent: undefined,
    ...input,
  };
}

/** Put `issue` in Build with an approved, attacked two-slice Design, through op "flow" and the
 * store's record writer.
 * @param {(input: Parameters<typeof args>[0]) => Promise<string>} call @param {number} issue */
export async function inBuild(call, issue) {
  /** @param {"design" | "plan" | "build"} to */
  const moveTo = async (to) => {
    assert.doesNotMatch(await call({ op: "flow", issue, to }), REFUSAL);
  };
  await moveTo("design");
  const line = "no change";
  const lines = { ui: line, api: line, server: "one function", db: line, external: line };
  const test = "unit test: existing a.test.js. For this change, prove it works with npm test";
  const more = { deploy: line, test, notDelivered: "none" };
  const slices = [
    { title: "First", text: "do one" },
    { title: "Second", text: "do two" },
  ];
  const { design, error } = checkDesign({ lines: { ...lines, ...more }, slices });
  if (!design) throw new Error(error);
  const at = "2026-11-28T10:00:00Z";
  const ok = writeFlowRecord(issue, (f) =>
    approve(f, design, { slices: { 1: "approve", 2: "approve" } }, at),
  );
  assert.ok("state" in ok);
  assert.ok("state" in writeFlowRecord(issue, (f) => saveAttack(f, [], at)));
  await moveTo("plan");
  await moveTo("build");
}
