// session-cost.log.js — one session log as the facts session-cost.js counts: model calls, tool calls,
// tool results, turns, dispatches. The log is streamed (it can be over 100 MB) and only the fields the
// tables need are kept. Also the rule for which logs are measured (finished, real work).
import { createReadStream, statSync } from "node:fs";
import { createInterface } from "node:readline";
import { parseJSON } from "../../lib/json.js";
import { costRise, counterOf, tokensOf } from "../../lib/session-usage.js";
import { SPAWN_TOOLS } from "../../lib/spawn-tools.js";

/** One model call. `context` is what the call read: input + cache read + cache write. `segment` counts
 * the compactions of the main session before it. `seq` is its order in the log.
 * @typedef {{ id: string, thread: string, agent: string, model: string, ts: number, end: number, turn: number, seq: number, segment: number, input: number, cacheRead: number, cacheWrite: number, context: number }} Call */
/** @typedef {{ command?: string, file_path?: string, op?: string, kind?: string, issue?: string, description?: string, subagent_type?: string, ranged: boolean }} ToolInput */
/** @typedef {{ id: string, name: string, input: ToolInput, thread: string, ts: number, turn: number }} ToolCall */
/** @typedef {{ id: string, thread: string, seq: number, segment: number, chars: number, error: boolean, head: string }} ToolResult */
/** @typedef {"owner" | "task notification" | "pulse" | "autonomous" | "compaction" | "other"} Cause */
/** @typedef {{ ts: number, cause: Cause, cost: number }} Turn */
/** @typedef {{ calls: Call[], tools: Map<string, ToolCall>, results: ToolResult[], turns: Turn[], first: number, last: number }} SessionLog */

/** @typedef {{ type?: string, text?: string, id?: string, name?: string, input?: Record<string, unknown>, tool_use_id?: string, content?: unknown, is_error?: boolean }} Block */
/** @typedef {import("../../lib/session-usage.js").UsageMessage & { subtype?: string, num_turns?: number, origin?: { kind?: string }, message?: { id?: string, model?: string, usage?: import("../../lib/session-usage.js").ApiUsage, content?: Block[] | string } }} Message */
/** @typedef {{ ts?: string, dir?: string, type?: string, message?: Message, payload?: { lastBeatAt?: string, lastCheckAt?: string } }} Line */

export const MAIN = "main";
const DAY_MS = 24 * 60 * 60 * 1000;

/** The big line types no table reads; the type stands in the first characters of a line. */
const SKIPPED = /"type":"(?:tasks|history|running|promotions|context|design|extAgent|form)"/;
const HEAD = 110;

/** @param {string} file @returns {AsyncGenerator<Line>} */
async function* linesOf(file) {
  const input = createReadStream(file);
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (!line || SKIPPED.test(line.slice(0, HEAD))) continue;
    try {
      yield /** @type {Line} */ (parseJSON(line));
    } catch {} // the last line of a killed session can be cut
  }
}

/** The owner typed, or answered a card or a board question. @param {Line} l */
const isOwnerLine = (l) =>
  l.type === "user_input" || l.type === "reply" || (l.type === "task_update" && l.dir === "in");

/** Finished: not written for 24 hours. A log has no end line; a session that waits for the owner goes
 * quiet and writes on. @param {string} file @param {number} now @returns {boolean} */
export const isFinished = (file, now) => now - statSync(file).mtimeMs > DAY_MS;

/** Real work: at least one `result` and one line from the owner, typed or a card's reply.
 * @param {string} file @returns {Promise<boolean>} */
export async function isRealWork(file) {
  let result = false;
  let owner = false;
  for await (const l of linesOf(file)) {
    if (l.type === "event" && l.message?.type === "result") result = true;
    if (l.type === "user_input" || l.type === "reply") owner = true;
    if (result && owner) return true;
  }
  return false;
}

/** @param {unknown} content the characters a tool result puts into the context (an image is not text)
 * @returns {string} */
function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content == null ? "" : JSON.stringify(content);
  return /** @type {Block[]} */ (content)
    .map((b) => b.text ?? (b.type === "image" ? "" : JSON.stringify(b)))
    .join("");
}

/** @param {Message} m @returns {Block[]} */
const blocksOf = (m) => (Array.isArray(m.message?.content) ? m.message.content : []);

/** @param {Message} m @returns {Pick<Call, "input" | "cacheRead" | "cacheWrite" | "context">} */
function contextOf(m) {
  const { input, cacheRead, cacheCreate } = tokensOf(m.message?.usage);
  return { input, cacheRead, cacheWrite: cacheCreate, context: input + cacheRead + cacheCreate };
}

const KEPT = ["command", "file_path", "op", "kind", "issue", "description", "subagent_type"];

/** @param {Record<string, unknown>} input @returns {ToolInput} */
function inputOf(input) {
  /** @type {Record<string, string>} */
  const kept = {};
  for (const k of KEPT) {
    const v = input[k];
    if (typeof v === "string" || typeof v === "number") kept[k] = String(v);
  }
  return { ...kept, ranged: input.offset !== undefined || input.limit !== undefined };
}

/** Reads one log. `startCost` is the cost counter the log started from (session-usage.js).
 * @param {string} file @param {number} startCost @returns {Promise<SessionLog>} */
export async function readSession(file, startCost) {
  /** @type {SessionLog} */
  const log = { calls: [], tools: new Map(), results: [], turns: [], first: 0, last: 0 };
  /** @type {Map<string, Call>} */
  const byId = new Map();
  /** What happened since the last turn end. */
  let since = { owner: false, pulse: false, autonomous: false };
  /** @type {import("../../lib/session-usage.js").Counter | null} */
  let counter = null;
  let segment = 0;
  let turnStart = 0;
  /** Only the main session is compacted in the log. @param {string} thread */
  const segmentOf = (thread) => (thread === MAIN ? segment : 0);

  /** @param {Message} m @param {number} ts */
  function onAssistant(m, ts) {
    const id = m.message?.id;
    if (!id) return;
    const thread = m.parent_tool_use_id ?? MAIN;
    let call = byId.get(id);
    if (!call) {
      const at = { turn: log.turns.length, seq: log.calls.length, segment: segmentOf(thread) };
      const model = m.message?.model ?? "unknown";
      const agent = thread === MAIN ? MAIN : (m.subagent_type ?? "unknown");
      call = { id, thread, agent, model, ts, end: ts, ...at, ...contextOf(m) };
      byId.set(id, call);
      log.calls.push(call);
    }
    call.end = ts;
    for (const b of blocksOf(m)) {
      if (b.type !== "tool_use" || !b.id || !b.name) continue;
      const input = inputOf(b.input ?? {});
      log.tools.set(b.id, { id: b.id, name: b.name, input, thread, ts, turn: log.turns.length });
    }
  }

  /** @param {Message} m */
  function onUser(m) {
    const thread = m.parent_tool_use_id ?? MAIN;
    const at = { thread, seq: log.calls.length, segment: segmentOf(thread) };
    for (const b of blocksOf(m)) {
      if (b.type !== "tool_result" || !b.tool_use_id) continue;
      const text = textOf(b.content);
      const size = { chars: text.length, head: text.slice(0, 300) };
      log.results.push({ id: b.tool_use_id, ...at, ...size, error: b.is_error === true });
    }
  }

  /** @param {Message} m @returns {Cause} */
  function causeOf(m) {
    if (m.origin?.kind === "task-notification") return "task notification";
    if (m.num_turns === 0) return "compaction";
    if (since.owner) return "owner";
    if (since.pulse) return "pulse";
    return since.autonomous ? "autonomous" : "other";
  }

  /** @param {Message} m @param {number} ts */
  function onResult(m, ts) {
    const next = counterOf(m);
    const before = counter ?? (next && { ...next, cost: startCost });
    const cost = next ? costRise(before, next) : 0;
    log.turns.push({ ts, cause: causeOf(m), cost });
    counter = next ?? counter;
    since = { owner: false, pulse: false, autonomous: false };
    turnStart = ts;
  }

  /** A pulse beat or an autonomous check is stamped inside its state line.
   * @param {string | undefined} at */
  const isNew = (at) => at !== undefined && at !== null && Date.parse(at) > turnStart;

  /** What can start the next turn. @param {Line} l */
  function onStarter(l) {
    if (isOwnerLine(l)) since.owner = true;
    if (l.type === "pulse") since.pulse ||= isNew(l.payload?.lastBeatAt);
    if (l.type === "autonomousMode") since.autonomous ||= isNew(l.payload?.lastCheckAt);
  }

  /** @param {Message} m @param {number} ts */
  function onMessage(m, ts) {
    if (m.type === "assistant") onAssistant(m, ts);
    if (m.type === "user") onUser(m);
    if (m.type === "result") onResult(m, ts);
    if (m.subtype === "compact_boundary") segment += 1;
  }

  for await (const l of linesOf(file)) {
    const ts = Date.parse(l.ts ?? "") || log.last;
    log.first ||= ts;
    log.last = ts;
    onStarter(l);
    if (l.type === "event" && l.message) onMessage(l.message, ts);
  }
  return log;
}

/** @param {ToolCall} t */
export const isDispatch = (t) => SPAWN_TOOLS.has(t.name);
