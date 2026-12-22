// The hub list logic, pure: each row's screen state, label, shown name, port and waiting text, the
// list order, the buttons, the address and tab name, and the groups (needs you, then one per domain;
// rows by name inside, never by state). No React, no DOM. Used by the hub page (through
// ui/app/src/pages/hub/rows.js) and `xenomoon hub` (ui/server/cli/hub-print.js). Rows come from
// GET /api/hub/status and /stream (HubViewRow, server.js:19-21); start/stop as lifecycle.js allows.

import { isPort } from "./port.js";
import { shortenPath } from "./short-path.js";
import { stuckLabel } from "./stuck-label.js";

/** A row as the hub sends it: the HubRow (ui/server/features/hub/rows.js:23-31) plus the probe result
 * (ui/server/features/hub/status.js:9-11: state on|held|off|unbound|unknown, status, reason, conflict)
 * plus `watch: "no-stream"` (server.js:19-20, set in withEntry server.js:54-59). `status` is the project
 * status payload (ui/server/core/http/status.js:16-19: state idle|working|stuck|waiting, lastLine, sessions, at, since).
 * @typedef {import("../server/features/hub/server.js").HubViewRow} HubViewRow */
/** @typedef {import("../server/features/hub/server.js").HubView} HubView */

/**
 * `on-no-status`: the row is on but carries no readable project status (not heard yet).
 * @typedef {"needs-you" | "stuck" | "working" | "idle" | "on-no-status" | "no-stream" | "held" | "unknown" | "unbound" | "off"} ScreenState
 */
/** `waiting` (the project's lastLine) and `domain` (the row's domain, "" when it has none) are
 * present only on "needs-you"; `activity` (the tool in use or last text line, project folder cut
 * out) only on "working", and only when the server sent one. `idleNote` only on an older server's on row.
 * @typedef {{ state: ScreenState, label: string, waiting?: string, domain?: string, activity?: string, idleNote?: string }} RowScreen */
/** @typedef {{ paused: boolean | null, running: number | null, idleSupported: boolean | null }} IdleFacts */
/** `open`: the project's own page can be opened (exactly when addressOf gives an address).
 * @typedef {{ start: boolean, stop: boolean, open: boolean }} RowActions */
/** `address`: the project's own page, shown and offered to open, only while its server is on.
 * @typedef {{ row: HubViewRow, screen: RowScreen, actions: RowActions, address: string | null }} RowItem */
/** One group of the page: "needs-you" (title "Needs you"), `domain:<name>` (title the domain name
 * as sent) or "no-domain" (title "No domain"). Items stand by name, then id.
 * @typedef {{ key: string, title: string, items: RowItem[] }} RowSection */

/** @type {Record<ScreenState, string>} */
export const LABELS = {
  "needs-you": "needs you",
  stuck: "stuck",
  working: "working",
  idle: "idle",
  "on-no-status": "on, no status yet",
  "no-stream": "on, update this install",
  held: "port used by another project",
  unknown: "state not known",
  unbound: "no port set",
  off: "off",
};

/** Screen states of a running server of this project (stop applies). */
const ON_STATES = new Set(["needs-you", "stuck", "working", "idle", "on-no-status", "no-stream"]);

/** @param {HubViewRow} row @returns {ScreenState} */
function stateOf(row) {
  if (row.state !== "on") return row.state;
  if (row.watch === "no-stream") return "no-stream";
  const project = row.status?.state;
  if (project === "waiting") return "needs-you";
  if (project === "stuck" || project === "working" || project === "idle") return project;
  return "on-no-status";
}

/** The row's go idle facts (#168), one rule for the hub's status answer and the page: for an "on" row
 * with a project status, `idleSupported` says whether the status carries `paused` (false: an older
 * server), `paused` and `running` as sent; null for every other row and for an older server's.
 * @param {HubViewRow} row @returns {IdleFacts} */
export function idleOf(row) {
  const status = row.state === "on" ? row.status : undefined;
  if (!status || typeof status !== "object")
    return { paused: null, running: null, idleSupported: null };
  const paused = /** @type {unknown} */ (status.paused);
  const running = /** @type {unknown} */ (status.running);
  if (typeof paused !== "boolean") return { paused: null, running: null, idleSupported: false };
  return { paused, running: typeof running === "number" ? running : null, idleSupported: true };
}

export const OLDER_VERSION = "go idle not supported (older version)";

/** The pause's two state words from the running count, the one copy for the hub row and the tools'
 * texts (#168): "pausing: N agent(s) still running" while work runs, else "idle, safe to install";
 * never "paused". With `since`, " since <since>" follows the first word.
 * @param {number | null} running @param {string} [since] @returns {string} */
export function pauseWords(running, since) {
  const at = since ? ` since ${since}` : "";
  if (!running) return `idle${at}, safe to install`;
  return `pausing${at}: ${running} ${running === 1 ? "agent" : "agents"} still running`;
}

/** The label of a paused row: work still running, or idle and safe to install.
 * @param {number | null} running @returns {string} */
export const pausedLabel = (running) => pauseWords(running);

/** The pause button an "on" row offers (#168): "idle" when not paused, "continue" when paused, null
 * for a row that is not on and for an older server's row (no `paused` in its status).
 * @param {HubViewRow} row @returns {"idle" | "continue" | null} */
export function pauseActionOf(row) {
  const { paused, idleSupported } = idleOf(row);
  if (!idleSupported) return null;
  return paused ? "continue" : "idle";
}

/** The row's screen state and label; the waiting text and domain only for "needs-you"; the
 * activity, project folder cut out (short-path.js shortenPath), only for "working" when it was sent.
 * A paused row's label is pausedLabel; an older server's on row carries `idleNote` (OLDER_VERSION).
 * @param {HubViewRow} row @returns {RowScreen} */
export function screenOf(row) {
  const state = stateOf(row);
  const idle = idleOf(row);
  const base = state === "stuck" ? stuckLabel(row.status?.since) : LABELS[state];
  const label = idle.paused ? pausedLabel(idle.running) : base;
  /** @type {RowScreen} */
  const screen =
    idle.idleSupported === false ? { state, label, idleNote: OLDER_VERSION } : { state, label };
  if (state === "needs-you")
    return { ...screen, waiting: row.status?.lastLine ?? "", domain: domainOf(row) };
  const activity = /** @type {unknown} */ (row.status?.activity);
  if (state === "working" && typeof activity === "string" && activity !== "")
    return { ...screen, activity: shortenPath(activity, { project: row.status?.path }) };
  return screen;
}

/** @param {string} a @param {string} b @returns {number} */
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The row's name when it is text, else "": hub-api.js does not check it, and a name that is no
 * text must not throw where the page sorts or labels rows (outside each row's own guard).
 * @param {HubViewRow} row @returns {string} */
export function nameOf(row) {
  const name = /** @type {unknown} */ (row.name);
  return typeof name === "string" ? name : "";
}

/** The row's domain when it is non-empty text, else "" (unbound row, or a value hub-api.js did not check).
 * @param {HubViewRow} row @returns {string} */
function domainOf(row) {
  const domain = /** @type {unknown} */ (row.domain);
  return typeof domain === "string" ? domain : "";
}

/** Name, then id: a row's place never depends on its state. @param {RowItem} a @param {RowItem} b */
const byNameThenId = (a, b) => byText(nameOf(a.row), nameOf(b.row)) || byText(a.row.id, b.row.id);

/** The project's own address while its server is on and its port is an integer from 1 to 65535
 * (a number, not a string); null otherwise.
 * @param {HubViewRow} row @returns {string | null} */
export function addressOf(row) {
  const port = /** @type {unknown} */ (row.port);
  return row.state === "on" && isPort(port) ? `http://127.0.0.1:${port}/` : null;
}

/** The browser window name the row's page opens in: the same for the same id and port, another for
 * another port. Starts with a letter, since names starting with "_" are reserved.
 * @param {HubViewRow} row @returns {string} */
export function tabNameOf(row) {
  return `xenomoon-${row.id}-${row.port}`;
}

/** The row's shown name: its id when the name is the empty text, else the name exactly as sent (a
 * name that is no text renders as before; the page's row guard catches one that cannot render).
 * @param {HubViewRow} row @returns {string} */
export function nameText(row) {
  return row.name === "" ? row.id : row.name;
}

/** The port shown while the row has no address (":3103"), or null when it has no port.
 * @param {HubViewRow} row @returns {string | null} */
export function portText(row) {
  return row.port !== null ? `:${row.port}` : null;
}

/** The text under a "needs-you" row: what it waits for, or a plain sentence when the project sent
 * no question; undefined for any other row.
 * @param {RowScreen} screen @returns {string | undefined} */
export function waitingText(screen) {
  if (screen.waiting === undefined) return undefined;
  return screen.waiting || "It is waiting for you.";
}

/** Whether lifecycle.js doStart could go on for an off row: not stale (lifecycle.js:92-99), a port
 * (lifecycle.js:100-103), no other row on the same port that is on (lifecycle.js:108-110).
 * @param {HubViewRow} row @param {HubViewRow[]} rows @returns {boolean} */
function canStart(row, rows) {
  if (row.stale || row.port === null) return false;
  return !rows.some((r) => r.id !== row.id && r.port === row.port && r.state === "on");
}

/** The buttons a row offers. On rows: stop, and open while they have a port. Off rows: start when lifecycle would start them. Held / unknown: lifecycle refuses both start and stop
 * (refuseUnclear, lifecycle.js:74-87), and the port serves another or an unclear server, so nothing.
 * Unbound: start is refused (no port) and stop is a no-op (lifecycle.js:132-134), so nothing.
 * @param {HubViewRow} row @param {HubViewRow[]} rows all rows of the same view
 * @returns {RowActions} */
export function actionsOf(row, rows) {
  const state = stateOf(row);
  const open = addressOf(row) !== null;
  if (ON_STATES.has(state)) return { start: false, stop: true, open };
  if (state === "off" && row.port !== null && canStart(row, rows))
    return { start: true, stop: false, open };
  return { start: false, stop: false, open };
}

/** The page's groups, in order: "Needs you" (any domain) when a row needs you, then one group per
 * domain in alphabetical order, then "No domain" for rows without one. A row is in exactly one
 * group; inside a group rows stand by name, then id, so a state change never moves a row inside
 * its domain. Each item carries the row's screen, actions and address.
 * @param {HubViewRow[]} rows @returns {RowSection[]} */
export function rowSections(rows) {
  /** @type {RowItem[]} */
  const needs = [];
  /** @type {Map<string, RowItem[]>} */
  const byDomain = new Map();
  for (const row of rows) {
    const item = {
      row,
      screen: screenOf(row),
      actions: actionsOf(row, rows),
      address: addressOf(row),
    };
    const group = item.screen.state === "needs-you" ? needs : (byDomain.get(domainOf(row)) ?? []);
    group.push(item);
    if (group !== needs) byDomain.set(domainOf(row), group);
  }
  /** @type {RowSection[]} */
  const sections = [];
  if (needs.length) sections.push({ key: "needs-you", title: "Needs you", items: needs });
  for (const domain of [...byDomain.keys()].filter((d) => d !== "").sort(byText))
    sections.push({ key: `domain:${domain}`, title: domain, items: byDomain.get(domain) ?? [] });
  const none = byDomain.get("");
  if (none) sections.push({ key: "no-domain", title: "No domain", items: none });
  for (const s of sections) s.items.sort(byNameThenId);
  return sections;
}
