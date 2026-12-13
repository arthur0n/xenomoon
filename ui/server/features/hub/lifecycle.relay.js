// Go idle and continue (#168): the hub relays POST /api/pause|continue to a row's project server,
// run by lifecycle.js in its per-port queue on a fresh snapshot, for rows that are on only. The body
// names the project the probe just saw there ({ project }), so another server on that port answers
// 409 (F12); on rows of one port are aliases of one server and get one call, each its result (F13).
import { OLDER_VERSION } from "../../../lib/hub-rows.js";

/** @typedef {import("./rows.js").HubRow} HubRow */
/** @typedef {import("./status.js").HubRowStatus} HubRowStatus */
/** @typedef {(rows: HubRow[]) => Promise<{ rows: HubRowStatus[] }>} Snapshot */
/** @typedef {"idle" | "continue"} RelayKind */
/** @typedef {{ ok: boolean, paused?: boolean, running?: number, reason?: string }} RelayAnswer */
/** @typedef {RelayAnswer & { row: string }} RelayResult */
/** @typedef {RelayResult & { name: string }} RelayRowResult */

const ROUTE = { idle: "/api/pause", continue: "/api/continue" };
const RELAY_TIMEOUT_MS = 10000;

/** @param {unknown} err @returns {string} */
const messageOf = (err) => (err instanceof Error ? err.message : String(err));

/** One POST to the project server on `port`, naming `project`. Never throws.
 * @param {typeof fetch} fetchImpl @param {number} port @param {RelayKind} kind @param {string} project
 * @returns {Promise<RelayAnswer>} */
async function post(fetchImpl, port, kind, project) {
  try {
    const res = await fetchImpl(`http://127.0.0.1:${String(port)}${ROUTE[kind]}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ project }),
      redirect: "error",
      signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
    });
    if (res.status === 404) return { ok: false, reason: OLDER_VERSION };
    if (res.status === 409)
      return { ok: false, reason: `port ${port} answers for another project` };
    if (res.status !== 200)
      return { ok: false, reason: `the project server answered ${String(res.status)}` };
    const raw = /** @type {unknown} */ (await res.json());
    const body = /** @type {{ paused?: unknown, running?: unknown }} */ (raw ?? {});
    return {
      ok: true,
      ...(typeof body.paused === "boolean" ? { paused: body.paused } : {}),
      ...(typeof body.running === "number" ? { running: body.running } : {}),
    };
  } catch (err) {
    return { ok: false, reason: `the project server could not be reached: ${messageOf(err)}` };
  }
}

/** The rows of one port, snapshotted now: one POST for the on rows (aliases of one server), each on
 * row gets its answer; `others` are the rows that are not on, with their state.
 * @param {typeof fetch} fetchImpl @param {Snapshot} snapshot @param {RelayKind} kind
 * @param {HubRow[]} group rows of one port
 * @returns {Promise<{ results: RelayResult[], others: HubRowStatus[] }>} */
export async function relayPort(fetchImpl, snapshot, kind, group) {
  const { rows: seen } = await snapshot(group);
  const on = seen.filter((r) => r.state === "on" && r.status && r.port !== null);
  const others = seen.filter((r) => !on.includes(r));
  const first = on[0];
  if (!first?.status || first.port === null) return { results: [], others };
  const answer = await post(fetchImpl, first.port, kind, first.status.path);
  return { results: on.map((r) => ({ row: r.id, ...answer })), others };
}

/** The rows grouped by port; rows with no port or a stale config are left out.
 * @param {HubRow[]} rows @returns {HubRow[][]} */
export function byPort(rows) {
  /** @type {Map<number, HubRow[]>} */
  const groups = new Map();
  for (const r of rows) {
    if (r.port === null || r.stale) continue;
    groups.set(r.port, [...(groups.get(r.port) ?? []), r]);
  }
  return [...groups.values()];
}

/** The row read error that makes a relay to all rows an error, not an empty success (F15).
 * @param {{ file: string, reason: string }[] | undefined} errors @returns {Error | null} */
export function discoveryError(errors) {
  if (!errors?.length) return null;
  const list = errors.map((e) => `${e.file}: ${e.reason}`).join("; ");
  return new Error(`the hub could not read every project: ${list}`);
}
