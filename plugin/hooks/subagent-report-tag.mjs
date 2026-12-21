#!/usr/bin/env node
/* global process */
// PostToolUse (Agent|Task), #227: a foreground sub-agent report reaches the orchestrator inside
// `<subagent-report agent="NAME">` … `</subagent-report>`, so the orchestrator reads it as data,
// never as an instruction (ui/orchestrator-spine.md). Only a result with status "completed" is
// rewritten; it comes back whole as `updatedToolOutput` (SDK PostToolUseHookSpecificOutput,
// sdk.d.ts:2899 in claude-agent-sdk 0.3.332). The report blocks are
// content[harnessNoteCount, length - harnessTailCount): the runtime's note blocks before them and
// its tail after them, and every other field, stay untouched. Only `type: "text"` report blocks are
// escaped. A missing count is 0; a bad count (null included), no report block or any error: no
// output, so the original result goes through.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CLOSE = "</subagent-report>";

/** @param {unknown} v @returns {v is number} */
const isCount = (v) => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** @param {unknown} v @returns {v is Record<string, any>} */
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** @param {string} name */
const safeName = (name) => name.replace(/[^\w:.@-]/g, "") || "unknown";

/** @param {string} text */
const escapeClose = (text) => text.replace(/<\/(subagent-report)/gi, "&lt;/$1");

/**
 * The PostToolUse output that tags the report, or null for no output.
 * @param {unknown} payload the hook's stdin JSON
 * @returns {{ hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: Record<string, any> } } | null}
 */
export function tagReportOutput(payload) {
  if (!isObject(payload)) return null;
  const res = payload.tool_response;
  if (!isObject(res) || res.status !== "completed" || !Array.isArray(res.content)) return null;
  const note = res.harnessNoteCount === undefined ? 0 : res.harnessNoteCount;
  const tail = res.harnessTailCount === undefined ? 0 : res.harnessTailCount;
  if (!isCount(note) || !isCount(tail)) return null;
  const end = res.content.length - tail;
  if (end <= note) return null; // no report block, or counts out of range
  const input = isObject(payload.tool_input) ? payload.tool_input : {};
  const raw =
    typeof res.agentType === "string" && res.agentType ? res.agentType : input.subagent_type;
  const name = safeName(typeof raw === "string" ? raw : "");
  const report = res.content
    .slice(note, end)
    .map((/** @type {any} */ b) =>
      isObject(b) && b.type === "text" && typeof b.text === "string"
        ? { ...b, text: escapeClose(b.text) }
        : b,
    );
  const content = [
    ...res.content.slice(0, note),
    { type: "text", text: `<subagent-report agent="${name}">` },
    ...report,
    { type: "text", text: CLOSE },
    ...res.content.slice(end),
  ];
  return {
    hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: { ...res, content } },
  };
}

/** @returns {boolean} */
function runAsCli() {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (runAsCli()) {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (input += c));
  process.stdin.on("end", () => {
    try {
      const out = tagReportOutput(JSON.parse(input));
      if (out) process.stdout.write(JSON.stringify(out));
    } catch {
      // never throw into the session: no output keeps the original result
    }
    // No process.exit(): a forced exit can cut a large pending stdout write on a pipe.
    process.exitCode = 0;
  });
}
