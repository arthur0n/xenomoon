// temp-leftovers.trace.js — which /private/tmp folders a Xenomoon session made (#289, slice 11).
// Pure: reads the lines of a session log (.xenomoon/logs/session-*.ndjson) and gives one trace per
// top folder a Bash call made beyond doubt. Only two command shapes are proof:
// - one simple `mkdir <path>` (no flag, one path, a direct child of /tmp) with an empty result;
// - one simple `mktemp -d <template>`, whose result text names the exact folder it made.
// Both need `is_error: false` written in the result block: the Messages API tool_result field
// (the field the repo's other log readers use, e.g. weekly-health.js). A missing `is_error` is not
// read as success.
// Anything compound (&&, ||, ;, |, a subshell, a redirect) or unclear is no proof: a wrongly kept
// folder is fine, a wrong delete is not. Nothing of the log text leaves this file but folder names.
import { parseJSON } from "../../lib/json.js";

/** A folder one Bash call made (`exact`), its log line time and whether its result succeeded.
 * @typedef {{ exact: string, ts: number, ok: boolean }} Trace
 * A call still waiting for its result: one mkdir name, or one mktemp template.
 * @typedef {{ mkdir: string } | { template: { prefix: string, xs: number } }} Making */

const COMPOUND = /&|\||;|\$|`|\(|\)|<|>|\n|\r|\\|\*|\?|\[|\{/;
const TOP = /^(?:\/private)?\/tmp\/([^/]+)$/;
const SAFE = /^[\w.@+-]+$/;

/** @param {string} t */
const unquote = (t) => t.replace(/^(["'])(.*)\1$/, "$2");

/** The name of a direct child of /tmp or /private/tmp, or null. @param {string} arg */
function topName(arg) {
  const m = TOP.exec(arg.replace(/\/+$/, ""));
  return m?.[1] && SAFE.test(m[1]) && m[1] !== "." && m[1] !== ".." ? m[1] : null;
}

/** What one shell command makes beyond doubt, or null. @param {string} command @returns {Making | null} */
export function commandMaking(command) {
  if (COMPOUND.test(command)) return null;
  const w = command.trim().split(/\s+/).filter(Boolean).map(unquote);
  if (w[0] === "rtk") w.shift();
  const [cmd, ...rest] = w;
  const flags = rest.filter((a) => a.startsWith("-"));
  const args = rest.filter((a) => !a.startsWith("-"));
  const names = args.map(topName);
  if (names.length !== 1 || !names[0]) return null;
  if (cmd === "mkdir") return flags.length ? null : { mkdir: names[0] };
  if (cmd === "mktemp" && flags.length === 1 && flags[0] === "-d") {
    const m = /^(.*?)(X{3,})$/.exec(names[0] ?? "");
    return m ? { template: { prefix: m[1] ?? "", xs: (m[2] ?? "").length } } : null;
  }
  return null;
}

/** Is `name` this template filled in: the prefix plus exactly `xs` letters or digits?
 * @param {{ prefix: string, xs: number }} t @param {string} name */
export function fillsTemplate(t, name) {
  const rest = name.slice(t.prefix.length);
  return name.startsWith(t.prefix) && rest.length === t.xs && /^[A-Za-z0-9]+$/.test(rest);
}

/** Does this trace name this folder? @param {Trace} t @param {string} name */
export const traceNames = (t, name) => t.exact === name;

/** @typedef {{ type?: string, id?: string, name?: string, input?: { command?: unknown },
 *   tool_use_id?: string, is_error?: boolean, content?: unknown }} Block */

/** The content blocks of one log line. @param {string} line @returns {{ ts: number, blocks: Block[] }} */
function blocksOf(line) {
  try {
    const o = /** @type {{ ts?: string, message?: { message?: { content?: unknown } } }} */ (
      parseJSON(line)
    );
    const content = o?.message?.message?.content;
    const blocks = /** @type {Block[]} */ (Array.isArray(content) ? content : []);
    return { ts: Date.parse(o?.ts ?? ""), blocks };
  } catch {
    return { ts: NaN, blocks: [] };
  }
}

/** The text of a tool result: a string, or the text parts of a list. @param {unknown} c */
function resultText(c) {
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  const parts = /** @type {{ text?: unknown }[]} */ (c);
  return parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n");
}

/** The folders a finished call made, given its result. A mktemp counts only when its result is
 * exactly one line naming a folder that fills the template.
 * @param {Making} making @param {Block} result @returns {string[]} */
export function madeBy(making, result) {
  if ("mkdir" in making) return [making.mkdir];
  const lines = resultText(result.content).trim().split("\n");
  const name = lines.length === 1 ? topName(lines[0]?.trim() ?? "") : null;
  return name && fillsTemplate(making.template, name) ? [name] : [];
}

/** @typedef {Map<string, { ts: number, making: Making }>} Pending */

/** Fold one content block: a Bash call that makes a top folder waits for its result.
 * @param {Block} b @param {number} ts @param {Pending} pending @param {Trace[]} out */
function foldBlock(b, ts, pending, out) {
  if (!b || typeof b !== "object") return;
  const cmd = b.input?.command;
  if (b.type === "tool_use" && b.name === "Bash" && typeof cmd === "string" && b.id) {
    const making = commandMaking(cmd);
    if (making && Number.isFinite(ts)) pending.set(b.id, { ts, making });
  } else if (b.type === "tool_result") foldResult(b, pending, out);
}

/** Did the call clearly succeed? `is_error` must be written as false; a mkdir prints nothing on
 * success, so any text ("File exists") is a failure. @param {Making} making @param {Block} b */
export function succeeded(making, b) {
  if (b.is_error !== false) return false;
  return !("mkdir" in making) || resultText(b.content).trim() === "";
}

/** A result ends its waiting call: a trace per folder it made, failed unless it clearly succeeded.
 * @param {Block} b @param {Pending} pending @param {Trace[]} out */
function foldResult(b, pending, out) {
  const id = b.tool_use_id ?? "";
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  const ok = succeeded(p.making, b);
  for (const exact of madeBy(p.making, b)) out.push({ exact, ts: p.ts, ok });
}

/** Every trace of one session log. A call with no result line proves nothing.
 * @param {Iterable<string>} lines @returns {Trace[]} */
export function tracesFromLog(lines) {
  /** @type {Pending} */
  const pending = new Map();
  /** @type {Trace[]} */
  const out = [];
  for (const line of lines) {
    const made = line.includes("mkdir") || line.includes("mktemp");
    if (!made && !(pending.size && line.includes("tool_use_id"))) continue;
    const { ts, blocks } = blocksOf(line);
    for (const b of blocks) foldBlock(b, ts, pending, out);
  }
  return out;
}
