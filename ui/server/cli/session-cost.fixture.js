// Made-up session logs for the tests of session-cost.js: the lines, a project folder that holds them,
// and the report of one session.
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { measureAll } from "./session-cost.js";

export const OPTIONS = { contextThreshold: 150_000, gateMinutes: 30 };
const START = Date.parse("2026-01-05T10:00:00Z");
/** @param {number} minute @returns {string} */
export const at = (minute) => new Date(START + minute * 60_000).toISOString();

/** @param {number} minute @param {object} message */
export const event = (minute, message) => ({ ts: at(minute), dir: "out", type: "event", message });
/** @param {number} minute */
export const owner = (minute) => ({ ts: at(minute), dir: "in", type: "user_input", text: "go" });
/** @param {number} minute @param {number} cost @param {object} [more] */
export const result = (minute, cost, more = {}) =>
  event(minute, { type: "result", session_id: "s", total_cost_usd: cost, num_turns: 1, ...more });

/** One model call: `read` + `write` are its context, `tools` its tool calls by id.
 * @param {number} minute @param {string} id @param {{ read?: number, write?: number, tools?: Record<string, [string, object]>, sub?: [string, string] }} [o] */
export const call = (minute, id, { read = 0, write = 0, tools = {}, sub } = {}) =>
  event(minute, {
    type: "assistant",
    parent_tool_use_id: sub?.[0] ?? null,
    ...(sub ? { subagent_type: sub[1] } : {}),
    message: {
      id,
      model: "model-x",
      usage: { cache_read_input_tokens: read, cache_creation_input_tokens: write },
      content: Object.entries(tools).map(([tid, [name, input]]) => ({ type: "tool_use", id: tid, name, input })), // prettier-ignore
    },
  });

/** @param {number} minute @param {string} id @param {string} text @param {{ error?: boolean, sub?: string }} [o] */
export const back = (minute, id, text, { error = false, sub } = {}) =>
  event(minute, {
    type: "user",
    parent_tool_use_id: sub ?? null,
    message: { content: [{ type: "tool_result", tool_use_id: id, content: text, is_error: error }] }, // prettier-ignore
  });

/** @param {string} command @returns {[string, object]} */
export const bash = (command) => ["Bash", { command }];
/** @param {string} description @param {string} [type] @returns {[string, object]} */
export const agent = (description, type = "tester") => [
  "Agent",
  { description, subagent_type: type },
];

/** A made-up project with logs (tag → lines), written `hoursAgo`.
 * @param {string} name @param {Record<string, object[]>} logs @param {number} [hoursAgo] */
export function project(name, logs, hoursAgo = 48) {
  const dir = path.join(testTempDir("session-cost-"), name);
  const logDir = path.join(dir, ".xenomoon", "logs");
  mkdirSync(logDir, { recursive: true });
  const when = Date.now() / 1000 - hoursAgo * 3600;
  for (const [tag, lines] of Object.entries(logs)) {
    const file = path.join(logDir, `session-${tag}.ndjson`);
    writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    utimesSync(file, when, when);
  }
  return { dir, logDir };
}

/** The report of these made-up sessions (tag → lines) of one project.
 * @param {Record<string, object[]>} logs @param {import("./session-cost.measure.js").Options} [options] */
export const reportOf = (logs, options = OPTIONS) =>
  measureAll(
    [{ label: "project-A", dir: project("p", logs).logDir, tags: Object.keys(logs) }],
    options,
  );

/** The report of one made-up session.
 * @param {object[]} lines @param {import("./session-cost.measure.js").Options} [options] */
export const report = (lines, options = OPTIONS) => reportOf({ t: lines }, options);
