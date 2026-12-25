// session-start-size.js — read-only: how big a fresh project session start is, and which tools
// its main session rarely calls (#257). Reads <project>/.xenomoon/logs/session-*.ndjson; writes nothing.
//
//   node ui/server/cli/session-start-size.js [--project <name|dir>] [--first "<prompt>"] [--json]
//
// Log line shapes: every line is `{ ts, dir, ...msg }` (connection.js:118-119). An SDK message is
// `{ dir: "out", type: "event", message }` (stream.js:328); the owner's prompt is
// `{ dir: "in", type: "user_input", text }` (session-client-messages.js:327).
// Fresh start: the log's first `system/init` session_id is in no older log (a resume reuses it).
// Size: the first main assistant message (parent_tool_use_id null, sdk.d.ts:4451), its usage counted
// once: input + cache_creation_input + cache_read_input tokens. A streamed response is several
// events with one message.id whose usage is not final (sdk.d.ts:4443), so the last event of that id
// gives it; the result message's usage is the whole turn's, not the first request's. `--first` keeps only the starts
// whose first user_input text equals it, sent before any assistant reply.
// Tools: per tool, the share of fresh starts whose main session calls it (tool_use blocks with
// parent_tool_use_id null); helper calls (parent_tool_use_id set) in their own column.
// Rare = main share under 10%. The tool list is the union of the starts' init `tools`.

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseJSON } from "../../lib/json.js";
import { logFile, logTags } from "./token-history.covered.js";
import { resolveLogDir } from "./token-history.measure.js";

/** A tool is rare when fewer than this share of fresh main starts call it. */
export const RARE_SHARE = 0.1;

/** @typedef {{ input_tokens?: number, cache_creation_input_tokens?: number, cache_read_input_tokens?: number }} Usage */
/** @typedef {{ type?: string, name?: string }} Block */
/** @typedef {{ type?: string, subtype?: string, session_id?: string, tools?: string[], parent_tool_use_id?: string | null, message?: { id?: string, usage?: Usage, content?: Block[] | string } }} SdkMsg */
/** @typedef {{ dir?: string, type?: string, text?: string, message?: SdkMsg }} LogLine */
/** @typedef {{ tag: string, sessionId: string | null, firstInput: string | null, inputBeforeReply: boolean, size: number | null, tools: string[], mainTools: Set<string>, helperTools: Set<string> }} Start */
/** @typedef {{ tool: string, main: number, mainShare: number, helper: number, helperShare: number, rare: boolean }} ToolShare */

/** @param {Usage | undefined} u */
const inputSize = (u) =>
  (u?.input_tokens ?? 0) +
  (u?.cache_creation_input_tokens ?? 0) +
  (u?.cache_read_input_tokens ?? 0);

/** Read one session log's lines; an unreadable file or line is skipped.
 * @param {string} file @returns {LogLine[]} */
function readLines(file) {
  /** @type {LogLine[]} */
  const out = [];
  /** @type {string} */
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return out;
  }
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      out.push(/** @type {LogLine} */ (parseJSON(line)));
    } catch {}
  }
  return out;
}

/** Fold one assistant message's tool_use blocks into the main or helper set.
 * @param {Start} s @param {SdkMsg} m */
function foldTools(s, m) {
  const content = m.message?.content;
  if (!Array.isArray(content)) return;
  const into = m.parent_tool_use_id == null ? s.mainTools : s.helperTools;
  for (const b of content) if (b?.type === "tool_use" && b.name) into.add(b.name);
}

/** Note the first user_input of the log, and whether it came before any reply.
 * @param {Start} s @param {LogLine} l @param {boolean} replied */
function foldInput(s, l, replied) {
  if (l.dir !== "in" || l.type !== "user_input" || s.firstInput !== null) return;
  s.firstInput = l.text ?? "";
  s.inputBeforeReply = !replied;
}

/** Note the log's first init: its session id and the tools the session loaded.
 * @param {Start} s @param {SdkMsg} m */
function foldInit(s, m) {
  if (m.type !== "system" || m.subtype !== "init" || s.sessionId !== null) return;
  s.sessionId = m.session_id ?? null;
  s.tools = m.tools ?? [];
}

/** What one log says about its session start.
 * @param {string} tag @param {LogLine[]} lines @returns {Start} */
export function readStart(tag, lines) {
  /** @type {Start} */
  const s = {
    tag,
    sessionId: null,
    firstInput: null,
    inputBeforeReply: false,
    size: null,
    tools: [],
    mainTools: new Set(),
    helperTools: new Set(),
  };
  let replied = false;
  /** @type {string | undefined} the first main message.id; its last event's usage is the size */
  let firstId;
  /** a main event of another id ends the first message's run: same-id events are consecutive */
  let firstDone = false;
  for (const l of lines) {
    foldInput(s, l, replied);
    const m = l.type === "event" ? l.message : undefined;
    if (!m) continue;
    foldInit(s, m);
    if (m.type !== "assistant") continue;
    replied = true;
    if (m.parent_tool_use_id == null && !firstDone) {
      if (s.size !== null && m.message?.id !== firstId) firstDone = true;
      else {
        firstId ??= m.message?.id;
        s.size = inputSize(m.message?.usage);
      }
    }
    foldTools(s, m);
  }
  return s;
}

/** The fresh starts of a log folder, oldest first: a log whose first init session_id was seen in
 * an older log is a resume and is left out; so is a log with no init.
 * @param {string} logDir @returns {Start[]} */
export function freshStarts(logDir) {
  const seen = new Set();
  /** @type {Start[]} */
  const out = [];
  for (const tag of logTags(logDir)) {
    const s = readStart(tag, readLines(logFile(logDir, tag)));
    if (!s.sessionId || seen.has(s.sessionId)) continue;
    seen.add(s.sessionId);
    out.push(s);
  }
  return out;
}

/** Keep the starts whose first prompt is `first`, sent before any reply; no `first` keeps all.
 * @param {Start[]} starts @param {string | undefined} first */
export const withFirst = (starts, first) =>
  first === undefined ? starts : starts.filter((s) => s.firstInput === first && s.inputBeforeReply);

/** Per tool, how many starts call it in the main session and in a helper, rarest first.
 * @param {Start[]} starts @returns {ToolShare[]} */
export function toolShares(starts) {
  const names = new Set(starts.flatMap((s) => [...s.tools, ...s.mainTools, ...s.helperTools]));
  const n = starts.length;
  const share = (/** @type {number} */ k) => (n ? Math.round((1000 * k) / n) / 1000 : 0);
  return [...names]
    .map((tool) => {
      const main = starts.filter((s) => s.mainTools.has(tool)).length;
      const helper = starts.filter((s) => s.helperTools.has(tool)).length;
      const mainShare = share(main);
      return {
        tool,
        main,
        mainShare,
        helper,
        helperShare: share(helper),
        rare: main < RARE_SHARE * n,
      };
    })
    .sort((a, b) => a.mainShare - b.mainShare || a.tool.localeCompare(b.tool));
}

/** The report for a log folder. @param {string} logDir @param {string | undefined} first */
export function report(logDir, first) {
  const starts = withFirst(freshStarts(logDir), first);
  const sizes = starts.map((s) => ({ tag: s.tag, size: s.size }));
  const measured = /** @type {number[]} */ (sizes.map((s) => s.size).filter((v) => v !== null));
  const median = measured.length
    ? [...measured].sort((a, b) => a - b)[Math.floor((measured.length - 1) / 2)]
    : null;
  return { first: first ?? null, starts: starts.length, median, sizes, tools: toolShares(starts) };
}

/** @param {ReturnType<typeof report>} r @returns {string} */
export function renderText(r) {
  const pct = (/** @type {number} */ v) => `${Math.round(v * 100)}%`;
  const lines = [
    `fresh starts: ${r.starts}${r.first === null ? "" : ` (first prompt: ${JSON.stringify(r.first)})`}`,
    `first request size (median input tokens): ${r.median ?? "none"}`,
    ...r.sizes.map((s) => `  ${s.tag}  ${s.size ?? "no reply"}`),
    "tool  main  helper  rare",
    ...r.tools.map(
      (t) =>
        `  ${t.tool}  ${t.main} (${pct(t.mainShare)})  ${t.helper} (${pct(t.helperShare)})  ${t.rare ? "rare" : ""}`,
    ),
  ];
  return lines.join("\n");
}

/** Run the command. @param {string[]} argv @param {string} root the install folder
 * @returns {{ code: number, out: string }} */
export function run(argv, root) {
  const { values } = parseArgs({
    args: argv,
    options: { project: { type: "string" }, first: { type: "string" }, json: { type: "boolean" } },
  });
  const p = resolveLogDir(root, values.project);
  if (!p.ok) return { code: 1, out: `session-start-size: ${p.message}` };
  const r = report(p.dir, values.first);
  return { code: 0, out: values.json ? JSON.stringify(r, null, 2) : renderText(r) };
}

if (import.meta.main === true) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const { code, out } = run(process.argv.slice(2), root);
  (code ? console.error : console.log)(out);
  process.exitCode = code;
}
