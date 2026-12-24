// `xenomoon hub`: print the running hub as the hub page shows it. Groups, order, labels, name, port
// and waiting text come only from ui/lib/hub-rows.js, the error words from ui/lib/hub-notice-text.js;
// the other sentences repeat HubNotices.jsx's JSX literals. Control characters print as \xNN.
// Reads GET /api/hub/status with no Origin and the hub's own Host (server.js guardError), within 5 s.
import { nameText, portText, rowSections, waitingText } from "../../lib/hub-rows.js";
import { errorText, errorsTitle } from "../../lib/hub-notice-text.js";

/** @typedef {import("../../lib/hub-rows.js").HubView} HubView */
/** @typedef {import("../../lib/hub-rows.js").RowItem} RowItem */

export const NOT_RUNNING = "the hub is not running; start it with: npm run hub";
const TIMEOUT_MS = 5000;

// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** Every control character as visible text, so text from the hub cannot drive the terminal: C0,
 * DEL and C1 (the ESC of an escape sequence too) as `\xNN`; the Unicode line and direction controls
 * (U+061C, U+200E/F, U+2028/9, U+202A-E, U+2066-9) as `\uNNNN`. Other text stays as it is. Run on
 * each finished line, after the split on "\n". @param {string} line @returns {string} */
export const visible = (line) =>
  line.replace(CONTROL, (c) => {
    const code = c.charCodeAt(0);
    return code <= 0xff
      ? `\\x${code.toString(16).padStart(2, "0")}`
      : `\\u${code.toString(16).padStart(4, "0")}`;
  });

/** @param {string} text @param {string} pad @returns {string[]} */
const indented = (text, pad) => text.split("\n").map((line) => `${pad}${line}`);

/** One row's lines: name · label [· domain] [· address], then its waiting or activity text.
 * @param {RowItem} item @returns {string[]} */
function rowLines({ row, screen, address }) {
  const parts = [String(nameText(row)), screen.label];
  if (screen.domain) parts.push(screen.domain);
  const place = address ?? portText(row);
  if (place) parts.push(place);
  const under = waitingText(screen) ?? screen.activity;
  return [`  ${parts.join(" · ")}`, ...(under ? indented(under, "    ") : [])];
}

/** The hub view as text lines: the read errors first, then each group's title and its rows.
 * @param {HubView} view @returns {string[]} */
export function hubText(view) {
  /** @type {string[]} */
  const lines = [];
  if (view.errors.length) {
    lines.push(errorsTitle(view.errors.length));
    lines.push("Projects from the last good copy are shown; fix the file to update them.");
    for (const err of view.errors) lines.push(`  ${errorText(err)}`);
  }
  if (!view.rows.length) lines.push("No projects yet");
  for (const section of rowSections(view.rows)) {
    lines.push(section.title);
    for (const item of section.items) lines.push(...rowLines(item));
  }
  return lines.map(visible);
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === "object" && v !== null;

/** The view's arrays, and in each row what every row's text needs: text id and state.
 * @param {unknown} body @returns {body is HubView} */
export const isView = (body) =>
  isObject(body) &&
  Array.isArray(body.errors) &&
  Array.isArray(body.rows) &&
  body.rows.every((r) => isObject(r) && typeof r.id === "string" && typeof r.state === "string");

/** Request the hub's status and print it; resolves to the exit code.
 * @param {{ port: number, fetch: typeof fetch, log: (line: string) => void, errLog: (line: string) => void }} deps
 * @returns {Promise<number>} */
export async function printHub({ port, fetch, log, errLog }) {
  const url = `http://127.0.0.1:${port}/api/hub/status`;
  /** @type {Response} */
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const name = /** @type {{ name?: unknown }} */ (err)?.name;
    errLog(name === "TimeoutError" ? `the hub did not answer within 5 s at ${url}` : NOT_RUNNING);
    return 1;
  }
  if (res.status !== 200) {
    errLog(`the hub answered HTTP ${res.status} at ${url}`);
    return 1;
  }
  /** @type {unknown} */
  let body;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  /** @type {string[] | null} */
  let lines = null;
  try {
    if (isView(body)) lines = hubText(body);
  } catch {
    lines = null; // a field the check above does not cover made the text fail
  }
  if (!lines) {
    errLog(`unreadable answer from the hub at ${url}`);
    return 1;
  }
  for (const line of lines) log(line);
  return 0;
}
