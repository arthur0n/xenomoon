// The sessions of one hub row, pure: one item per session the project sent (label, one-line text,
// the address that attaches to it, its own tab name), the target of row Open and of a new session. No React, no
// DOM, no fetch. Used by the hub page through ui/app/src/pages/hub/rows.js. The entries come from
// the project status `sessionList` (ui/server/core/http/status.js SessionEntry), unchecked.

import { LABELS, addressOf, tabNameOf, waitingText } from "./hub-rows.js";
import { shortenPath } from "./short-path.js";
import { issueLabel } from "./issue-ref.js";

/** @typedef {import("./hub-rows.js").HubViewRow} HubViewRow */

/** @typedef {"needs-you" | "stuck" | "working" | "idle"} SessionState */
/** One session of a row. `text` is one line ("" when there is nothing to show); `address` opens
 * the project page attached to this session; `tabName` is the same for the same session; `issues`
 * names the issues the session holds (#271, "#12, x#3"), absent when it holds none.
 * @typedef {{ key: string, state: SessionState, label: string, text: string, address: string, tabName: string, issues?: string }} SessionItem */
/** Where a new session opens: the project page with no session key, in a tab named for this click.
 * @typedef {{ address: string, name: string }} NewSessionTarget */

/** @param {unknown} v @returns {string} */
const textOf = (v) => (typeof v === "string" ? v : "");

/** @param {string} t @returns {string} */
const oneLine = (t) => t.replace(/\s*[\r\n]+\s*/g, " ");

/** A new-session token made safe for a window name: every character outside [A-Za-z0-9_-] becomes "_".
 * @param {string} t @returns {string} */
const nameSafe = (t) => t.replace(/[^A-Za-z0-9_-]/g, "_");

const SESSION_KEY = /^[A-Za-z0-9_-]{1,128}$/;

/** A session key as a project server makes it (ui/server/core/session.js:376, randomUUID()): 1 to
 * 128 characters of [A-Za-z0-9_-]. Anything else (".", "..", "/", text that needs encoding) is no
 * key, so a key never changes the path of an address it is put in, nor collides as a tab name.
 * @param {unknown} value @returns {value is string} */
export const isSessionKey = (value) => typeof value === "string" && SESSION_KEY.test(value);

/** The one tab name of a session (#192): the hub's Open and the project page that shows the session
 * both use it, so the browser finds the tab the session is in. Never equals a "xenomoon-new-" name.
 * @param {string} key @returns {string} */
export const sessionTabName = (key) => `xenomoon-session-${key}`;

/** @param {unknown} state @returns {SessionState} */
function stateOf(state) {
  if (state === "waiting") return "needs-you";
  return state === "stuck" || state === "working" ? state : "idle";
}

/** @param {Record<string, unknown>} entry @param {SessionState} state @param {HubViewRow} row
 * @returns {string} */
function textFor(entry, state, row) {
  const lastLine = textOf(entry.lastLine);
  if (state === "needs-you") {
    const waiting = textOf(entry.waiting) || lastLine;
    return waitingText({ state, label: LABELS[state], waiting }) ?? "";
  }
  const activity = textOf(entry.activity);
  if (state === "working" && activity !== "") {
    const project = row.status?.path;
    return shortenPath(activity, typeof project === "string" ? { project } : {});
  }
  return lastLine;
}

/** The issues an entry holds (#271, status.js SessionEntry `issues`) as one text, `#12, x#3`; ""
 * when it holds none or the server sent none (an older one). A value that is no number or text is skipped.
 * @param {unknown} issues @returns {string} */
function issuesOf(issues) {
  if (!Array.isArray(issues)) return "";
  const values = /** @type {unknown[]} */ (issues).filter(
    (v) => (typeof v === "number" || typeof v === "string") && v !== "",
  );
  return /** @type {(number | string)[]} */ (values).map((v) => issueLabel(v)).join(", ");
}

/** The row's sessions in the order sent, only while the row has an address; an entry that is no
 * object or whose `key` fails isSessionKey is dropped, a state other than the four shows as idle.
 * @param {HubViewRow} row @returns {SessionItem[]} */
export function sessionsOf(row) {
  const base = addressOf(row);
  const list = /** @type {unknown} */ (row.status?.sessionList);
  if (base === null || !Array.isArray(list)) return [];
  /** @type {SessionItem[]} */
  const items = [];
  for (const raw of /** @type {unknown[]} */ (list)) {
    if (typeof raw !== "object" || raw === null) continue;
    const entry = /** @type {Record<string, unknown>} */ (raw);
    const key = entry.key;
    if (!isSessionKey(key)) continue;
    const state = stateOf(entry.state);
    const issues = issuesOf(entry.issues);
    items.push({
      key,
      state,
      label: LABELS[state],
      text: oneLine(textFor(entry, state, row)),
      address: `${base}?session=${encodeURIComponent(key)}`,
      tabName: sessionTabName(key),
      ...(issues ? { issues } : {}),
    });
  }
  return items;
}

/** What row Open does (#192): with the status's `openKey`, that session's page in its own tab
 * (sessionTabName, the tab session Open uses); without one (an older server), the newest session of
 * the row's list; with no live session, the bare page (it starts one) in the row's tab (tabNameOf).
 * Null while the row has no address.
 * @param {HubViewRow} row @returns {{ address: string, name: string } | null} */
export function rowOpenTarget(row) {
  const base = addressOf(row);
  if (base === null) return null;
  const key = /** @type {unknown} */ (row.status?.openKey);
  if (isSessionKey(key))
    return { address: `${base}?session=${encodeURIComponent(key)}`, name: sessionTabName(key) };
  const newest = sessionsOf(row).at(-1);
  return newest
    ? { address: newest.address, name: newest.tabName }
    : { address: base, name: tabNameOf(row) };
}

/** The project page with no session key (it starts a fresh session) and a tab name new for every
 * click (the caller passes a new token each time), in its own "xenomoon-new-" namespace so it never
 * equals a session tab name; null while the row has no address.
 * @param {HubViewRow} row @param {string} token @returns {NewSessionTarget | null} */
export function newSessionTarget(row, token) {
  const address = addressOf(row);
  return address === null
    ? null
    : { address, name: `xenomoon-new-${row.id}-${String(row.port)}-${nameSafe(token)}` };
}
