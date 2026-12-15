// token-history.js — the token loop's PERMANENT measurement store (the "token wiki").
//
// Deliberately SELF-CONTAINED: its own ~12-line NDJSON parser, no import of the framework's
// usage.js/parseSession. The token loop must be able to evolve its own metrics without touching
// framework http internals — the trivial parse duplication buys zero cross-domain coupling, so
// a D5 dedup sweep should leave it alone. This is the token domain, not the framework.
// Its only framework imports are pure helpers (json.js, profiles.js, project-paths.js): no config.js.
//
// Source of truth = .claude/token-audits/history.json (append-only; NEVER pruned — it is history).
// history.md is a generated view.
//
// Logs are read from <project>/.xenomoon/logs (snapshot + append only). The project comes from
// pickProject(): `--project <name|dir>` (a name in the install's `projects` map wins over a path
// of the same spelling), else the map's only project, else (no map entry) the root `projectDir`
// of <install>/.xenomoon.json; several projects and no flag, or no project at all → exit 1.
//
//   node ui/server/cli/token-history.js append   [--project <name|dir>] --sessions a,b --offender "…" --opp id:55000 --note "…" [--date YYYY-MM-DD]
//   node ui/server/cli/token-history.js snapshot  [--project <name|dir>] --sessions a,b       # print metrics JSON, write nothing (fix-arm BEFORE/AFTER)
//   node ui/server/cli/token-history.js snapshot  [--project <name|dir>] --global             # print the global snapshot
//   node ui/server/cli/token-history.js land      --opp id --moved true|false|pending [--delta-tok N] [--delta-cost N] [--result "…"]
//   node ui/server/cli/token-history.js pending   [--json]                # list opportunities awaiting confirmation
//   node ui/server/cli/token-history.js render                           # regenerate history.md + history.html (the daily dashboard)
//   node ui/server/cli/token-history.js pending    [--json]                 # list every opportunity still moved:"pending" so no forward-looking fix rots unconfirmed
//   node ui/server/cli/token-history.js cover     --project <name|dir> (--sessions a,b | --before YYYY-MM-DD) --note "…"   # covered without an audit
//   node ui/server/cli/token-history.js uncovered [--project <name|dir>] [--json]   # logs not covered: real | stub | in-progress
//   node ui/server/cli/token-history.js recost    --date YYYY-MM-DD --sessions a,b --project <name|dir> [--note "…"] [--offender "…"]
// `covered[]` holds {project, tag, how, note}; `project` is a short hash of the project's folder name.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseJSON } from "../../lib/json.js";
import { projectLogDir } from "../../lib/project-paths.js";
import { projectsOf, readProfiles } from "./profiles.js";
import {
  addCovered,
  coveredOf,
  findRecord,
  isCalendarDate,
  logTags,
  notReal,
  planCover,
  projectKey,
  uncoveredOf,
} from "./token-history.covered.js";
import {
  COST_METHOD,
  globalSnapshot as globalSnapshotIn,
  measure as measureIn,
  r4,
  resolveLogDir,
} from "./token-history.measure.js";
import { renderHtml, renderMd } from "./token-history.render.js";

export { pickProject } from "./token-history.measure.js";

/** @typedef {import("./token-history.measure.js").Opportunity} Opportunity */
/** @typedef {import("./token-history.measure.js").RunRecord} RunRecord */
/** @typedef {import("./token-history.measure.js").History} History */

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), "../../..");
// Run as a CLI only when executed directly; an import (the tests) gets the exports, no side effects.
// import.meta.main (Node >= 24.2) is true for the entry module even when it is run through a
// symlink, where comparing process.argv[1] with this file's path as text said false (#65).
const IS_MAIN = import.meta.main === true;
// XENOMOON_TOKEN_HISTORY_DIR moves the history files (the tests point it at a temp folder).
const DIR = process.env.XENOMOON_TOKEN_HISTORY_DIR ?? path.join(ROOT, ".claude/token-audits");
const JSON_PATH = path.join(DIR, "history.json");
const MD_PATH = path.join(DIR, "history.md");
const HTML_PATH = path.join(DIR, "history.html");

/** @returns {History} */
function loadHistory() {
  if (!existsSync(JSON_PATH)) {
    return {
      _doc: "PERMANENT token-spend time-series (the token wiki). Append-only — never prune; this is history. Edit via `npm run token-history` (append/land), never by hand. history.md is generated. Separate domain from .claude/framework-audits (linked by reference only).",
      records: [],
      covered: [],
    };
  }
  const h = /** @type {History} */ (parseJSON(readFileSync(JSON_PATH, "utf8")));
  if (!Array.isArray(h.records)) h.records = [];
  coveredOf(h);
  return h;
}

/** @param {History} h */
function save(h) {
  writeFileSync(JSON_PATH, JSON.stringify(h, null, 2) + "\n");
  writeFileSync(MD_PATH, renderMd(h));
  writeFileSync(HTML_PATH, renderHtml(h));
}

// ---- arg parsing ---------------------------------------------------------------------------
const argv = IS_MAIN ? process.argv.slice(2) : [];
const cmd = argv[0];
/** @type {Record<string, string>} */
const flags = {};
/** @type {string[]} */
const opps = [];
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (!a?.startsWith("--")) continue;
  const key = a.slice(2);
  const nxt = argv[i + 1];
  let val = "true";
  if (nxt !== undefined && !nxt.startsWith("--")) {
    val = nxt;
    i++;
  } else if (key === "project") die("--project needs a project name or a directory");
  if (key === "opp") opps.push(val);
  else flags[key] = val;
}
const csv = (/** @type {string|undefined} */ v) =>
  v
    ? v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

/**
 * @param {string} msg
 * @returns {never}
 */
function die(msg) {
  console.error(`token-history: ${msg}`);
  process.exit(1);
}

/**
 * A mistyped tag would otherwise measure as a silent $0 — poisoning the PERMANENT record.
 * @param {string[]} tags @returns {string[]} tags whose session log is missing
 */
function missingLogs(tags) {
  return tags.filter((t) => !existsSync(path.join(logDir(), `session-${t}.ndjson`)));
}

/** The bound project and its log dir, resolved on first use so only log-reading commands need a
 * project (see pickProject); a refusal exits 1.
 * @type {{ dir: string, project: string } | undefined} */
let pickedCache;
/** @returns {{ dir: string, project: string }} */
function picked() {
  if (pickedCache) return pickedCache;
  const p = resolveLogDir(ROOT, flags.project);
  if (!p.ok) die(p.message);
  pickedCache = p;
  return pickedCache;
}
const logDir = () => picked().dir;
const key = () => projectKey(picked().project);
/** The project folders `uncovered` reads: the `--project` one, else every project of the
 * install, else the legacy root `projectDir`; none → exit 1. @returns {string[]} */
function localProjects() {
  if (flags.project) return [picked().project];
  const dirs = projectsOf(ROOT).map((p) => p.dir);
  if (dirs.length) return dirs;
  const saved = readProfiles(ROOT);
  if (saved.ok && saved.projectDir) return [saved.projectDir];
  return die("no project: pass --project <name|dir>");
}
/** A session with no result event has no cost to record: refuse it, nothing written.
 * @param {string} verb @param {string[]} tags */
function refuseNotReal(verb, tags) {
  const bad = notReal(logDir(), tags);
  if (bad.length)
    die(
      `refusing to ${verb} — not a finished session (no result event): ${bad.join(", ")}; nothing written`,
    );
}
const measure = (/** @type {string[]} */ tags) => measureIn(tags, logDir);
const globalSnapshot = () => globalSnapshotIn(logDir);

if (cmd === "snapshot") {
  if (flags.global) {
    console.log(JSON.stringify(globalSnapshot(), null, 2));
  } else {
    const tags = csv(flags.sessions);
    const miss = missingLogs(tags);
    if (miss.length)
      console.error(`token-history: WARN missing session log(s): ${miss.join(", ")}`);
    console.log(JSON.stringify(measure(tags), null, 2));
  }
} else if (cmd === "append") {
  const sessions = csv(flags.sessions);
  if (!sessions.length) die("append needs --sessions a,b,c");
  const miss = missingLogs(sessions);
  if (miss.length)
    die(
      `refusing to append — missing session log(s): ${miss.join(", ")} (typo? the permanent history must stay trustworthy)`,
    );
  refuseNotReal("append", sessions);
  const date = flags.date ?? new Date().toISOString().slice(0, 10);
  /** @type {Opportunity[]} */
  const opportunities = opps.map((spec) => {
    const parts = spec.split(":");
    const est = parts[1];
    return {
      id: parts[0] ?? "",
      estSavingTok: est ? Number(est) : null,
      landed: false,
      moved: /** @type {boolean|"pending"|null} */ (null),
      deltaTok: /** @type {number|null} */ (null),
      deltaCost: /** @type {number|null} */ (null),
      result: /** @type {string|null} */ (null),
    };
  });
  /** @type {RunRecord} */
  const rec = {
    date,
    sessions,
    covered: measure(sessions),
    global: globalSnapshot(),
    topOffender: flags.offender ?? "",
    opportunities,
    processNote: flags.note ?? "",
    costMethod: COST_METHOD,
    globalCostMethod: COST_METHOD,
  };
  const h = loadHistory();
  h.records.push(rec);
  addCovered(h, key(), sessions, "audited", flags.note ?? "");
  save(h);
  if (rec.covered.incompleteSessions.length)
    console.error(
      `token-history: WARN incomplete session(s) — no SDK result events; token totals recovered from assistant events, cost unknown: ${rec.covered.incompleteSessions.join(", ")}`,
    );
  console.log(
    `ok  token-history: appended ${date} (${sessions.length} sessions, covered $${rec.covered.cost}, global hit ${rec.global.hitRate}%) → history.json + history.md`,
  );
} else if (cmd === "land") {
  const id = opps[0];
  if (!id) die("land needs --opp <id>");
  const h = loadHistory();
  /** @type {Opportunity|null} */
  let hitOne = null;
  for (let i = h.records.length - 1; i >= 0 && !hitOne; i--) {
    const rec = h.records[i];
    if (rec) hitOne = rec.opportunities.find((o) => o.id === id) ?? null;
  }
  if (!hitOne) die(`no opportunity with id "${id}" in history.json`);
  const o = /** @type {Opportunity} */ (hitOne);
  o.landed = true;
  if (flags.moved !== undefined)
    o.moved = flags.moved === "pending" ? "pending" : flags.moved === "true";
  if (flags["delta-tok"] !== undefined) o.deltaTok = Number(flags["delta-tok"]);
  if (flags["delta-cost"] !== undefined) o.deltaCost = r4(Number(flags["delta-cost"]));
  if (flags.result !== undefined) o.result = flags.result;
  save(h);
  console.log(`ok  token-history: landed ${id} (moved=${o.moved}) → history.json + history.md`);
} else if (cmd === "pending") {
  // Every opportunity ever landed with moved:"pending" — the forward-looking fixes whose real Δ
  // isn't measured yet. /token-audit step 7 enumerates these each run and tries to confirm each,
  // so a pending never rots unconfirmed (it either flips to true|false or is re-surfaced next run).
  const h = loadHistory();
  const pend = h.records.flatMap((rec) =>
    rec.opportunities.filter((o) => o.moved === "pending").map((o) => ({ filed: rec.date, o })),
  );
  if (flags.json) {
    console.log(
      JSON.stringify(
        pend.map(({ filed, o }) => ({
          id: o.id,
          filed,
          estSavingTok: o.estSavingTok,
          result: o.result,
        })),
        null,
        2,
      ),
    );
  } else if (!pend.length) {
    console.log("ok  token-history: no opportunities awaiting confirmation (0 pending)");
  } else {
    console.log(
      `token-history: ${pend.length} pending opportunit${pend.length === 1 ? "y" : "ies"} awaiting confirmation ` +
        "(flip each with `land --opp <id> --moved true|false --delta-tok N`):",
    );
    for (const { filed, o } of pend)
      console.log(
        `    ${o.id}  (filed ${filed}, est ${o.estSavingTok ?? "—"} tok)${o.result ? ` — ${o.result}` : ""}`,
      );
  }
} else if (cmd === "cover") {
  // Mark real sessions covered without an audit; stubs, in-progress logs and covered tags are
  // left out and counted. A named tag with no log is refused and nothing is written.
  const note = flags.note;
  if (!note || note === "true") die('cover needs --note "…"');
  const named = csv(flags.sessions);
  const before = flags.before;
  if (!named.length && (!before || before === "true"))
    die("cover needs --sessions a,b or --before YYYY-MM-DD");
  if (before !== undefined && !isCalendarDate(before))
    die(`--before "${before}" is not a calendar date YYYY-MM-DD; nothing read or written`);
  const miss = missingLogs(named);
  if (miss.length) die(`refusing to cover — no session log for: ${miss.join(", ")}`);
  const tags = named.length
    ? named
    : logTags(logDir()).filter((t) => t.slice(0, 10) < String(before));
  const h = loadHistory();
  const plan = planCover({ h, key: key(), logDir: logDir(), tags });
  addCovered(h, key(), plan.add, "skipped", note);
  if (plan.add.length) save(h);
  console.log(
    `ok  token-history: covered ${plan.add.length} session(s) as skipped; left out: ${plan.already} already covered, ${plan.stub} stub(s), ${plan.inProgress} in progress`,
  );
} else if (cmd === "uncovered") {
  // Per local project, the logs not in the covered list, classed from the file as it is now.
  const h = loadHistory();
  const rows = localProjects().map((dir) => ({
    project: path.basename(path.resolve(dir)),
    logs: uncoveredOf(h, projectKey(dir), projectLogDir(dir)),
  }));
  if (flags.json) console.log(JSON.stringify(rows, null, 2));
  else
    for (const r of rows) {
      console.log(`${r.project}: ${r.logs.length} uncovered`);
      for (const l of r.logs) console.log(`    ${l.tag}  ${l.class}`);
    }
} else if (cmd === "recost") {
  // Recompute the cost of the ONE record of that date with exactly those sessions.
  const sessions = csv(flags.sessions);
  const date = flags.date;
  if (!date || !sessions.length || !flags.project)
    die("recost needs --date YYYY-MM-DD --sessions a,b --project <name|dir>");
  const h = loadHistory();
  const found = findRecord(h, date, sessions);
  if (!found.ok) die(found.message);
  const miss = missingLogs(sessions);
  if (miss.length)
    die(`refusing to recost — missing session log(s): ${miss.join(", ")}; nothing written`);
  refuseNotReal("recost", sessions);
  const rec = found.rec;
  rec.covered = measure(rec.sessions);
  rec.costMethod = COST_METHOD;
  if (flags.note !== undefined) rec.processNote = flags.note;
  if (flags.offender !== undefined) rec.topOffender = flags.offender;
  addCovered(h, key(), rec.sessions, "audited", rec.processNote);
  save(h);
  console.log(`ok  token-history: recost ${date} → covered $${rec.covered.cost} (costMethod last)`);
} else if (cmd === "render") {
  // Regenerate history.md + history.html from history.json without changing any data.
  save(loadHistory());
  console.log("ok  token-history: regenerated history.md + history.html");
} else if (IS_MAIN) {
  die(
    `unknown command "${cmd ?? ""}" — use: append | snapshot | land | pending | render | cover | uncovered | recost`,
  );
}
