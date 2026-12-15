// token-history.covered.js — which session logs the token audit has covered (history.json `covered[]`),
// how a log reads right now (real, stub, in progress), and the record `recost` picks. Pure over the
// history object and a log folder: the entry file loads, writes and prints. An entry stores a short
// hash of the project's name (its folder name), never the name or a path; an entry is never removed.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseJSON } from "../../lib/json.js";

/** @typedef {{ project: string, tag: string, how: "audited"|"skipped", note: string }} CoveredEntry */
/** @typedef {"real"|"stub"|"in-progress"} LogClass */
/** @typedef {import("./token-history.measure.js").History} History */
/** @typedef {import("./token-history.measure.js").RunRecord} RunRecord */

/** The project's name is its folder name; the stored key is the first 8 hex of its sha256.
 * @param {string} projectDir @returns {string} */
export function projectKey(projectDir) {
  const name = path.basename(path.resolve(projectDir));
  return createHash("sha256").update(name).digest("hex").slice(0, 8);
}

/** The covered list of a history; a history without the field gets an empty one.
 * @param {History} h @returns {CoveredEntry[]} */
export function coveredOf(h) {
  if (!Array.isArray(h.covered)) h.covered = [];
  return h.covered;
}

/** @param {History} h @param {string} key @param {string} tag */
export const isCovered = (h, key, tag) =>
  coveredOf(h).some((e) => e.project === key && e.tag === tag);

/** Add entries for tags not yet covered in that project; returns how many were added.
 * @param {History} h @param {string} key @param {string[]} tags
 * @param {"audited"|"skipped"} how @param {string} note @returns {number} */
export function addCovered(h, key, tags, how, note) {
  let added = 0;
  for (const tag of tags) {
    if (isCovered(h, key, tag)) continue;
    coveredOf(h).push({ project: key, tag, how, note });
    added += 1;
  }
  return added;
}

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
 * `recost` refuse them, so a stub or an in-progress log never enters `covered[]` as audited.
 * @param {string} logDir @param {string[]} tags @returns {string[]} */
export function notReal(logDir, tags) {
  return tags.flatMap((tag) => {
    const cls = classifyLog(logFile(logDir, tag));
    return cls === "real" ? [] : [`${tag} (${cls})`];
  });
}

/** Is `s` a real calendar date written YYYY-MM-DD? @param {string} s */
export function isCalendarDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** What `cover` would add: real sessions not covered yet; the rest is counted, never stored.
 * @param {{ h: History, key: string, logDir: string, tags: string[] }} input
 * @returns {{ add: string[], already: number, stub: number, inProgress: number }} */
export function planCover({ h, key, logDir, tags }) {
  const out = { add: /** @type {string[]} */ ([]), already: 0, stub: 0, inProgress: 0 };
  for (const tag of tags) {
    if (isCovered(h, key, tag)) out.already += 1;
    else {
      const cls = classifyLog(logFile(logDir, tag));
      if (cls === "real") out.add.push(tag);
      else if (cls === "stub") out.stub += 1;
      else out.inProgress += 1;
    }
  }
  return out;
}

/** The logs of one project not in the covered list, each with its class read now.
 * @param {History} h @param {string} key @param {string} logDir
 * @returns {{ tag: string, class: LogClass }[]} */
export function uncoveredOf(h, key, logDir) {
  return logTags(logDir)
    .filter((tag) => !isCovered(h, key, tag))
    .map((tag) => ({ tag, class: classifyLog(logFile(logDir, tag)) }));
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
