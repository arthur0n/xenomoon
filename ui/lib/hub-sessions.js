// The sessions of one hub row, pure: one item per session the project sent (label, one-line text,
// the address that attaches to it, its own tab name) and the target of a new session. No React, no
// DOM, no fetch. Used by the hub page through ui/app/src/pages/hub/rows.js. The entries come from
// the project status `sessionList` (ui/server/core/http/status.js SessionEntry), unchecked.

import { LABELS, addressOf, tabNameOf, waitingText } from "./hub-rows.js";
import { shortenPath } from "./short-path.js";

/** @typedef {import("./hub-rows.js").HubViewRow} HubViewRow */

/** @typedef {"needs-you" | "stuck" | "working" | "idle"} SessionState */
/** One session of a row. `text` is one line ("" when there is nothing to show); `address` opens
 * the project page attached to this session; `tabName` is the same for the same session.
 * @typedef {{ key: string, state: SessionState, label: string, text: string, address: string, tabName: string }} SessionItem */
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
    items.push({
      key,
      state,
      label: LABELS[state],
      text: oneLine(textFor(entry, state, row)),
      address: `${base}?session=${encodeURIComponent(key)}`,
      tabName: `${tabNameOf(row)}-${key}`,
    });
  }
  return items;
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
