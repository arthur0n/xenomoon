// The usage of every session log of one folder, each log's counter started from the earlier log of the
// same session it goes on from (session-usage.js holds the rule). Reads the files whole, one at a time.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseJSON } from "./json.js";
import { logUsage } from "./session-usage.js";

/** @typedef {import("./session-usage.js").LogUsage} LogUsage */
/** @typedef {import("./session-usage.js").LogSpan} LogSpan */
/** @typedef {import("./session-usage.js").UsageMessage} UsageMessage */

/** One log line can hold a cost or a call only with one of these two texts.
 * @param {string} line */
export const isUsageLine = (line) =>
  line.includes('"type":"assistant"') || line.includes('"type":"result"');

/** The status line the server writes when a log goes on with an earlier session (core/session.js).
 * @param {string} line */
const isResumeLine = (line) =>
  line.includes('"type":"status"') && line.includes('"text":"resumed session ');

/** @param {string} file @returns {{ log: ReturnType<typeof logUsage>, resumed: boolean }} */
function foldFile(file) {
  const log = logUsage();
  let resumed = false;
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {}
  for (const line of text.split("\n")) {
    resumed ||= isResumeLine(line);
    if (!isUsageLine(line)) continue;
    try {
      const m = /** @type {{ message?: UsageMessage }} */ (parseJSON(line)).message;
      if (m) log.add(m);
    } catch {}
  }
  return { log, resumed };
}

/** File name → usage, for every `.ndjson` of the folder, oldest first (a name starts with its ISO time).
 * @param {string} dir @returns {Map<string, LogUsage>} */
export function folderUsage(dir) {
  /** @type {string[]} */
  let files = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".ndjson"));
  } catch {}
  /** Session id → its logs so far. @type {Map<string, LogSpan[]>} */
  const spans = new Map();
  /** @type {Map<string, LogUsage>} */
  const out = new Map();
  for (const f of files.sort()) {
    const { log, resumed } = foldFile(path.join(dir, f));
    const { usage, span } = log.total((id) => spans.get(id) ?? [], resumed);
    if (span) spans.set(span.last.id, [...(spans.get(span.last.id) ?? []), span]);
    out.set(f, usage);
  }
  return out;
}
