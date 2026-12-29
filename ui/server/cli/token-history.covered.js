// token-history.covered.js — the session logs of a folder, how a log reads right now (real, stub, in
// progress), and the record `recost` picks. Pure over the history object and a log folder: the entry
// file loads, writes and prints. The frozen `covered[]` of history.json holds, per session, a short
// hash of the project's folder name, never the name or a path.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseJSON } from "../../lib/json.js";

/** @typedef {{ project: string, tag: string, how: "audited"|"skipped", note: string }} CoveredEntry */
/** @typedef {"real"|"stub"|"in-progress"} LogClass */
/** @typedef {import("./token-history.measure.js").History} History */
/** @typedef {import("./token-history.measure.js").RunRecord} RunRecord */

/** Does one SDK message carry a tool use (an assistant content block of type tool_use)?
 * @param {{ type?: string, message?: { content?: unknown } }} m */
const hasToolUse = (m) =>
  Array.isArray(m.message?.content) &&
  m.message.content.some(
    (/** @type {{ type?: unknown }} */ c) => c !== null && c?.type === "tool_use",
  );

/** Class of a session log as the file reads now: a result event → real; tool use and no result →
 * in progress; neither → stub. A stub can still get a turn later, so it is never stored.
 * @param {string} file @returns {LogClass} */
export function classifyLog(file) {
  let toolUse = false;
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {}
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      const m = /** @type {{ message?: { type?: string, message?: { content?: unknown } } }} */ (
        parseJSON(line)
      )?.message;
      if (!m) continue;
      if (m.type === "result") return "real";
      if (hasToolUse(m)) toolUse = true;
    } catch {}
  }
  return toolUse ? "in-progress" : "stub";
}

/** The session tags of a log folder, sorted (a tag is the ISO time the session started).
 * @param {string} logDir @returns {string[]} */
export function logTags(logDir) {
  try {
    return readdirSync(logDir)
      .filter((f) => f.startsWith("session-") && f.endsWith(".ndjson"))
      .map((f) => f.slice("session-".length, -".ndjson".length))
      .sort();
  } catch {
    return [];
  }
}

/** @param {string} logDir @param {string} tag */
export const logFile = (logDir, tag) => path.join(logDir, `session-${tag}.ndjson`);

/** The named sessions that are not real as their logs read now, as "tag (class)"; `append` and
 * `recost` refuse them, so a stub or an in-progress log never enters a record.
 * @param {string} logDir @param {string[]} tags @returns {string[]} */
export function notReal(logDir, tags) {
  return tags.flatMap((tag) => {
    const cls = classifyLog(logFile(logDir, tag));
    return cls === "real" ? [] : [`${tag} (${cls})`];
  });
}

/** The ONE record of that date with exactly those sessions (order ignored).
 * @param {History} h @param {string} date @param {string[]} sessions
 * @returns {{ ok: true, rec: RunRecord } | { ok: false, message: string }} */
export function findRecord(h, date, sessions) {
  const want = [...sessions].sort().join(",");
  const hits = h.records.filter(
    (r) => r.date === date && [...r.sessions].sort().join(",") === want,
  );
  const only = hits.length === 1 ? hits[0] : undefined;
  if (only) return { ok: true, rec: only };
  return {
    ok: false,
    message: `${hits.length} records of ${date} with sessions ${want}: recost needs exactly one`,
  };
}
