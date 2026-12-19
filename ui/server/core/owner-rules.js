// The owner's two switches per session (#222): `findings` and `design`, both off by default, and
// the lines written each time a switch answered for him. They live on the live session from its
// start (`ls.ownerRules`) and are saved per SDK session id in <project>/.xenomoon/owner-rules.json
// (the newest KEEP_SESSIONS sessions, KEEP_LINES lines each). Only this module writes the file:
// an agent's edit of it is refused (ui/lib/project-paths.js STATE_NAMES). A click before the SDK
// id exists stays on the live session and is saved when the id comes (saveOnId, called by
// connection.js onSessionId); a resumed session loads its saved switches (readOwnerRules).
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { writeAtomic } from "../../lib/install-config.js";
import { projectOwnerRulesFile } from "../../lib/project-paths.js";
import { PROJECT_DIR } from "./config.js";

/** @typedef {import("../../lib/types.js").OwnerRules} OwnerRules */
/** @typedef {import("../../lib/types.js").OwnerRuleLine} OwnerRuleLine */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** What these functions need of a live session: its SDK id (null until the SDK names it) and its
 * rules (absent on a test double). A LiveSession fits.
 * @typedef {{ id?: string | null, ownerRules?: OwnerRules }} RulesState */
/** A RulesState with its session's send. @typedef {RulesState & { send: (obj: OutMsg) => void }} RulesHolder */

export const KEEP_SESSIONS = 50;
export const KEEP_LINES = 20;

/** Both switches off, no line. @returns {OwnerRules} */
export function defaultRules() {
  return { findings: false, design: false, lines: [] };
}

/** One saved line, or null when it is not one. @param {unknown} v @returns {OwnerRuleLine | null} */
function lineFrom(v) {
  const l = /** @type {Partial<OwnerRuleLine> | null} */ (v);
  return l && typeof l.at === "string" && typeof l.text === "string"
    ? { at: l.at, text: l.text }
    : null;
}

/** One saved entry, its bad parts dropped. @param {unknown} v @returns {OwnerRules} */
function rulesFrom(v) {
  const e = /** @type {{ findings?: unknown, design?: unknown, lines?: unknown } | null} */ (v);
  const lines = Array.isArray(e?.lines) ? /** @type {unknown[]} */ (e.lines) : [];
  return {
    findings: e?.findings === true,
    design: e?.design === true,
    lines: lines
      .map(lineFrom)
      .filter((l) => l !== null)
      .slice(-KEEP_LINES),
  };
}

/** Every saved entry, oldest first; none when the file is missing or bad.
 * @param {string} dir @returns {Map<string, OwnerRules>} */
function readAll(dir) {
  try {
    const raw = /** @type {unknown} */ (
      JSON.parse(readFileSync(projectOwnerRulesFile(dir), "utf8"))
    );
    const sessions = /** @type {{ sessions?: unknown } | null} */ (raw)?.sessions;
    if (!sessions || typeof sessions !== "object" || Array.isArray(sessions)) return new Map();
    return new Map(Object.entries(sessions).map(([id, e]) => [id, rulesFrom(e)]));
  } catch {
    return new Map();
  }
}

/** The saved rules of SDK session `id`, or the defaults (no id, no entry, a bad file): what a
 * live session starts with (session.js startSession; a new session has no id, so both are off).
 * @param {string | null} id @param {string} [dir] @returns {OwnerRules} */
export function readOwnerRules(id, dir = PROJECT_DIR) {
  return (id ? readAll(dir).get(id) : undefined) ?? defaultRules();
}

/** Save `rules` under `id` as the newest entry; only the newest KEEP_SESSIONS stay.
 * @param {string} id @param {OwnerRules} rules @param {string} [dir]
 * @returns {boolean} whether the file now holds them (false: the write failed) */
export function saveOwnerRules(id, rules, dir = PROJECT_DIR) {
  const all = readAll(dir);
  all.delete(id);
  all.set(id, { ...rules, lines: rules.lines.slice(-KEEP_LINES) });
  const kept = [...all].slice(-KEEP_SESSIONS);
  try {
    const file = projectOwnerRulesFile(dir);
    mkdirSync(path.dirname(file), { recursive: true });
    const text = JSON.stringify({ sessions: Object.fromEntries(kept) }, null, 2) + "\n";
    return "ok" in writeAtomic(file, text);
  } catch {
    return false;
  }
}

/** A message only the owner's page may see, never written to the session log (connection.js
 * createLogger): the switches' snapshot, his click, and the rule's chat notice (`ownerRule`).
 * @param {{ type?: unknown, ownerRule?: unknown }} obj @returns {boolean} */
export function ownerOnly(obj) {
  return obj.type === "ownerRules" || obj.type === "owner_rules" || obj.ownerRule === true;
}

/** The snapshot the page gets. @param {OwnerRules | undefined} rules
 * @returns {import("../../lib/types.js").OwnerRulesMsg} */
export function ownerRulesMsg(rules) {
  const r = rules ?? defaultRules();
  return { type: "ownerRules", findings: r.findings, design: r.design, lines: r.lines };
}

/** Save the session's rules under its id, once it has one and they say anything (a switch on or a
 * line): the moment the SDK names the session (connection.js onSessionId), so a click made before
 * that is kept under this session's own id. @param {RulesState} holder @param {string} [dir] */
export function saveOnId(holder, dir = PROJECT_DIR) {
  const r = holder.ownerRules;
  if (holder.id && r && (r.findings || r.design || r.lines.length > 0))
    saveOwnerRules(holder.id, r, dir);
}

/** The owner's click (`owner_rules`): each switch given as a boolean is set, anything else is
 * ignored; the session's rules are saved when it has an id, and the snapshot goes back on `send`.
 * A change the file could not take is not made: the session keeps the old values and the snapshot
 * shows them, so a resume never brings back a switch the page showed as off.
 * @param {RulesState} holder @param {{ findings?: unknown, design?: unknown }} patch
 * @param {(obj: OutMsg) => void} send @param {string} [dir] */
export function setOwnerRules(holder, patch, send, dir = PROJECT_DIR) {
  const r = (holder.ownerRules ??= defaultRules());
  const next = { ...r };
  if (typeof patch.findings === "boolean") next.findings = patch.findings;
  if (typeof patch.design === "boolean") next.design = patch.design;
  const changed = next.findings !== r.findings || next.design !== r.design;
  if (changed && (!holder.id || saveOwnerRules(holder.id, next, dir))) {
    r.findings = next.findings;
    r.design = next.design;
  }
  send(ownerRulesMsg(r));
}

/** Slices 2 and 3: the two switches of the calling live session (both off when it has none).
 * @param {RulesState} holder @returns {{ findings: boolean, design: boolean }} */
export function ownerSwitches(holder) {
  const r = holder.ownerRules ?? defaultRules();
  return { findings: r.findings, design: r.design };
}

/** Slices 2 and 3: add one line to the session's list (the newest KEEP_LINES stay), save it when
 * the session has an id, and send the snapshot on the session's send.
 * @param {RulesHolder} holder @param {string} text @param {string} [dir] */
export function addOwnerRuleLine(holder, text, dir = PROJECT_DIR) {
  const r = (holder.ownerRules ??= defaultRules());
  r.lines = [...r.lines, { at: new Date().toISOString(), text }].slice(-KEEP_LINES);
  if (holder.id) saveOwnerRules(holder.id, r, dir);
  holder.send(ownerRulesMsg(r));
}
