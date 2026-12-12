// Pass a "stop this session" request from the hub to one row's project server. The row is probed
// again right before the request, and the stop goes out only when the port answers for this project.
// The request carries no Origin, refuses redirects and has a timeout. Never throws.
import { probeRow } from "./status.js";
import { isSessionKey } from "../../../lib/hub-sessions.js";

/** @typedef {import("./rows.js").HubRow} HubRow */
/** @typedef {import("./status.js").ProbeResult} ProbeResult */
/** @typedef {{ ok: boolean, code: number, reason?: string }} SessionStopResult */
/**
 * @typedef {{
 *   probe?: (row: HubRow) => Promise<ProbeResult>,
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number,
 * }} SessionStopOptions
 */

const STOP_TIMEOUT_MS = 5000;
const ENDED = "That session has already ended.";

/** A key that fails isSessionKey (".", "..", "/", anything that needs encoding) is refused as an
 * ended session before the probe, so it never reaches the project's address.
 * @param {HubRow} row @param {string} key @param {SessionStopOptions} [options]
 * @returns {Promise<SessionStopResult>} */
export async function stopRowSession(
  row,
  key,
  { probe = probeRow, fetchImpl = fetch, timeoutMs = STOP_TIMEOUT_MS } = {},
) {
  if (!isSessionKey(key)) return { ok: false, code: 404, reason: ENDED };
  const seen = await probe(row);
  if (seen.state !== "on") {
    return {
      ok: false,
      code: 409,
      reason:
        "The project's server is not running, or its port is used by another project. Start the project first.",
    };
  }
  /** @type {Response} */
  let res;
  try {
    res = await fetchImpl(
      `http://127.0.0.1:${String(row.port)}/api/sessions/${encodeURIComponent(key)}/stop`,
      { method: "POST", redirect: "error", signal: AbortSignal.timeout(timeoutMs) },
    );
  } catch {
    return {
      ok: false,
      code: 502,
      reason: "The project's server did not answer in time. Try again in a moment.",
    };
  }
  if (res.status === 200) return { ok: true, code: 200 };
  if (res.status === 404) return { ok: false, code: 404, reason: ENDED };
  return {
    ok: false,
    code: 502,
    reason: `The project's server could not stop the session (it answered ${String(res.status)}).`,
  };
}
