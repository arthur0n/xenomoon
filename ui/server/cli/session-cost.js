// session-cost.js — read-only: what sessions cost and where the tokens went, counted from their logs.
// Run it before and after a fix: `--json` keeps a run, `--compare` sets a later one beside it.
//
//   node ui/server/cli/session-cost.js --install <.xenomoon.json> --labels <file> [--sessions 2] [--since 2026-12-29] [--skip-listed <key>]
//   node ui/server/cli/session-cost.js --logs <session-….ndjson> … [--labels <file>]
//   … [--context-threshold 150000] [--gate-minutes 30] [--detail] [--json] [--compare <earlier.json>]
//
// --install takes, per project, the N newest logs that are finished and hold real work (session-cost.log.js
// holds the rule). Of the install file only each project's folder and domain are read.
// --labels is `{"<folder>": "<label>"}` or `{"<label>": {"dir": "<folder>"}}`. A project is printed by its
// label only, and one without a label is refused. --skip-listed <key> leaves out the session tags the
// label's entry lists under that key.
// --detail adds dispatch descriptions and commands: project text, never for a committed file.

import { readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { parseJSON } from "../../lib/json.js";
import { projectLogDir } from "../../lib/project-paths.js";
import { folderUsage } from "../../lib/session-usage.files.js";
import { parseProfiles } from "./profiles.js";
import { compareRefusal, printCompare, ratesOf } from "./session-cost.compare.js";
import { isFinished, isRealWork, readSession } from "./session-cost.log.js";
import { measureSession, mergeTables, topOf } from "./session-cost.measure.js";
import { printReport } from "./session-cost.print.js";
import { logFile, logTags } from "./token-history.covered.js";

/** @typedef {import("./session-cost.measure.js").Measured} Measured */
/** @typedef {import("./session-cost.measure.js").Options} Options */
/** @typedef {import("./session-cost.print.js").Report} Report */
/** @typedef {{ label: string, skip: Set<string> }} Label */
/** @typedef {{ label: string, dir: string, tags: string[] }} Pick */

/** Folder → label, from either shape of the labels file.
 * @param {string | undefined} file @param {string | undefined} skipKey @returns {Map<string, Label>} */
export function readLabels(file, skipKey) {
  /** @type {Map<string, Label>} */
  const out = new Map();
  if (!file) return out;
  const data = /** @type {Record<string, unknown>} */ (parseJSON(readFileSync(file, "utf8")));
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === "string") out.set(path.resolve(key), { label: value, skip: new Set() });
    else {
      const entry = /** @type {Record<string, unknown> | null} */ (value);
      const listed = skipKey ? entry?.[skipKey] : undefined;
      const skip = new Set(Array.isArray(listed) ? listed.map(String) : []);
      if (typeof entry?.dir === "string") out.set(path.resolve(entry.dir), { label: key, skip });
    }
  }
  return out;
}

/** The newest finished sessions with real work of one log folder, newest first.
 * @param {string} dir @param {{ count: number, since: string, skip: Set<string>, now: number }} rule
 * @returns {Promise<string[]>} */
export async function pickSessions(dir, { count, since, skip, now }) {
  /** @type {string[]} */
  const tags = [];
  for (const tag of logTags(dir).reverse()) {
    if (tags.length >= count || tag < since) break;
    const file = logFile(dir, tag);
    if (!skip.has(tag) && isFinished(file, now) && (await isRealWork(file))) tags.push(tag);
  }
  return tags;
}

/** @param {Pick[]} picks @param {Options} options @returns {Promise<Report>} */
export async function measureAll(picks, options) {
  /** @type {Measured[]} */
  const all = [];
  for (const { label, dir, tags } of picks) {
    if (!tags.length) continue;
    const usage = folderUsage(dir);
    for (const tag of tags) {
      const own = usage.get(path.basename(logFile(dir, tag)));
      if (!own) continue;
      const log = await readSession(logFile(dir, tag), own.startCost);
      all.push(measureSession(log, own, { label, tag }, options));
    }
  }
  return {
    options,
    sessions: all.map((m) => {
      const t = m.tables.totals?.all ?? {};
      const tokens = t.tokens ?? 0;
      return {
        label: m.label,
        tag: m.tag,
        cost: m.cost,
        startEstimated: m.startEstimated,
        tokens,
        output: t.output ?? 0,
        mainShare: tokens ? (m.tables.agents?.main?.tokens ?? 0) / tokens : 0,
        calls: t.calls ?? 0,
        turns: Object.values(m.tables.causes ?? {}).reduce((n, r) => n + (r.turns ?? 0), 0),
        dispatches: t.dispatches ?? 0,
        rates: ratesOf(m.tables),
      };
    }),
    skipped: picks.filter((p) => !p.tags.length).map((p) => p.label),
    tables: mergeTables(all.map((m) => m.tables)),
    turns: topOf(all.flatMap((m) => m.turns)),
    dispatches: topOf(all.flatMap((m) => m.dispatches)),
    results: topOf(all.flatMap((m) => m.results)),
  };
}

/** @param {string} message @returns {never} */
function die(message) {
  console.error(`session-cost: ${message}`);
  process.exit(1);
}

/** A whole number above zero from a flag. @param {string} name @param {string} text @returns {number} */
function numberFlag(name, text) {
  const n = Number(text);
  return Number.isInteger(n) && n > 0 ? n : die(`--${name} needs a whole number above 0`);
}

/** Each project of the install with its label. A project without one is named by its place in the file.
 * @param {string} install @param {Map<string, Label>} labels
 * @returns {(Label & { dir: string })[]} */
function labelledProjects(install, labels) {
  const parsed = parseProfiles(readFileSync(install, "utf8"));
  if (!parsed.ok) die(`the install file is not readable: ${parsed.reason}`);
  const projects = Object.values(parsed.projects);
  if (!projects.length) die("the install file has no projects");
  return projects.map((p, i) => {
    const found = labels.get(path.resolve(p.dir));
    const at = `project ${i + 1} of the install (domain ${p.domain ?? "none"})`;
    if (!found) die(`${at} has no label in --labels`);
    return { ...found, dir: projectLogDir(p.dir) };
  });
}

/** The named logs, one pick per folder. A log lies in `<project>/.xenomoon/logs`.
 * @param {string[]} files @param {Map<string, Label>} labels @returns {Pick[]} */
function picksOfLogs(files, labels) {
  /** @type {Map<string, Pick>} */
  const picks = new Map();
  for (const file of files.map((f) => path.resolve(f))) {
    const tag = /^session-(.+)\.ndjson$/.exec(path.basename(file))?.[1];
    if (!tag) die("--logs takes session-<tag>.ndjson files");
    const dir = path.dirname(file);
    const found = labels.get(path.resolve(dir, "../.."))?.label;
    if (labels.size && !found) die("the project of a log has no label in --labels");
    const label = found ?? `log folder ${picks.size + 1}`;
    const pick = picks.get(dir) ?? { label, dir, tags: [] };
    pick.tags.push(tag);
    picks.set(dir, pick);
  }
  return [...picks.values()];
}

/** @param {Report} r @returns {Report} the report without project text */
function withoutText(r) {
  const plain = (/** @type {import("./session-cost.measure.js").Top[]} */ list) =>
    list.map(({ what: _what, ...rest }) => rest);
  return {
    ...r,
    turns: plain(r.turns),
    dispatches: plain(r.dispatches),
    results: plain(r.results),
  };
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      install: { type: "string" },
      logs: { type: "boolean", default: false },
      labels: { type: "string" },
      sessions: { type: "string", default: "2" },
      since: { type: "string", default: "" },
      "skip-listed": { type: "string" },
      "context-threshold": { type: "string", default: "150000" },
      "gate-minutes": { type: "string", default: "30" },
      detail: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      compare: { type: "string" },
    },
  });
  if (Boolean(values.install) === values.logs) die("pass --install <file> or --logs <files…>");
  const labels = readLabels(values.labels, values["skip-listed"]);
  const options = {
    contextThreshold: numberFlag("context-threshold", values["context-threshold"]),
    gateMinutes: numberFlag("gate-minutes", values["gate-minutes"]),
  };
  const earlier = values.compare
    ? /** @type {Report} */ (parseJSON(readFileSync(values.compare, "utf8")))
    : null;
  const refusal = earlier && compareRefusal(earlier, { options });
  if (refusal) die(refusal);
  /** @type {Pick[]} */
  const picks = values.logs ? picksOfLogs(positionals, labels) : [];
  if (values.install) {
    const rule = { count: numberFlag("sessions", values.sessions), since: values.since };
    for (const { label, skip, dir } of labelledProjects(values.install, labels))
      picks.push({ label, dir, tags: await pickSessions(dir, { ...rule, skip, now: Date.now() }) });
  }
  const measured = await measureAll(picks, options);
  const report = values.detail ? measured : withoutText(measured);
  if (earlier) console.log(printCompare(earlier, report));
  else console.log(values.json ? JSON.stringify(report, null, 2) : printReport(report, values));
}

if (import.meta.main) await main();
