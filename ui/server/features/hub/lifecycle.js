// Start and stop a hub row's server through the install's own start_server / stop_server scripts.
// Every operation reads a fresh status snapshot first and refuses when the port is held, shared
// with a running row, or in an unclear state. One operation at a time per port, whatever the install.
import { execFile } from "node:child_process";
import { aggregate } from "./status.js";
import { byPort, discoveryError, relayPort } from "./lifecycle.relay.js";

/** @typedef {import("./rows.js").HubRow} HubRow */
/** @typedef {import("./status.js").HubRowStatus} HubRowStatus */
/** @typedef {import("./lifecycle.relay.js").RelayKind} RelayKind */
/** @typedef {import("./lifecycle.relay.js").RelayResult} RelayResult */
/** @typedef {import("./lifecycle.relay.js").RelayRowResult} RelayRowResult */
/** @typedef {{ status: number | null, stdout: string, stderr: string }} RunResult */
/** @typedef {(file: string, args: string[], opts: { cwd: string, env: NodeJS.ProcessEnv }) => Promise<RunResult>} Run */
/** @typedef {(rows: HubRow[]) => Promise<{ rows: HubRowStatus[] }>} Snapshot */
/** @typedef {() => { rows: HubRow[], errors?: { file: string, reason: string }[] }} Load */

/**
 * @typedef {{
 *   ok: boolean,
 *   code: number,
 *   state?: "on" | "off" | "unknown",
 *   noop?: boolean,
 *   reason?: string,
 *   tail?: string,
 * }} OpResult
 */

const TAIL_LINES = 15;
const RUN_TIMEOUT_MS = 20000;

/** `bash <file> ...args`; a non-zero exit resolves with its code, a spawn failure with null.
 * @type {Run} */
export function defaultRun(file, args, { cwd, env }) {
  return new Promise((resolve) => {
    execFile(
      "bash",
      [file, ...args],
      { cwd, env, timeout: RUN_TIMEOUT_MS },
      (err, stdout, stderr) => {
        const code = /** @type {{ code?: unknown } | null} */ (err)?.code;
        const status = err ? (typeof code === "number" ? code : null) : 0;
        resolve({ status, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

/** The last lines of stderr then stdout.
 * @param {RunResult} result @returns {string} */
function tailOf({ stderr, stdout }) {
  const lines = `${stderr}\n${stdout}`.split("\n").filter((line) => line.trim() !== "");
  return lines.slice(-TAIL_LINES).join("\n");
}

/** @param {HubRow} row @returns {NodeJS.ProcessEnv} */
function envFor(row) {
  return {
    ...process.env,
    PORT: String(row.port),
    ...(row.domain ? { XENOMOON_DOMAIN: row.domain } : {}),
  };
}

/** The row's own status and the other rows on its port, from one snapshot.
 * @param {Snapshot} snapshot @param {HubRow} row @param {HubRow[]} rows
 * @returns {Promise<{ self: HubRowStatus | undefined, peers: HubRowStatus[] }>} */
async function look(snapshot, row, rows) {
  const all = rows.some((r) => r.id === row.id) ? rows : [...rows, row];
  const { rows: seen } = await snapshot(all);
  const self = seen.find((r) => r.id === row.id);
  const peers = seen.filter((r) => r.id !== row.id && r.port === row.port);
  return { self, peers };
}

/** A refusal for a port that is held, or unknown; null when the state allows going on.
 * @param {HubRowStatus | undefined} self @returns {OpResult | null} */
function refuseUnclear(self) {
  if (!self) return { ok: false, code: 409, reason: "port state unknown: row not in snapshot" };
  if (self.state === "held") {
    return {
      ok: false,
      code: 409,
      reason: `port held by ${self.status?.path ?? "another project"}`,
    };
  }
  if (self.state === "unknown") {
    return { ok: false, code: 409, reason: `port state unknown: ${self.reason ?? "no reason"}` };
  }
  return null;
}

/** @param {Run} run @param {Snapshot} snapshot @param {HubRow} row @param {HubRow[]} rows
 * @returns {Promise<OpResult>} */
async function doStart(run, snapshot, row, rows) {
  if (row.stale) {
    const { file, reason } = row.stale;
    return {
      ok: false,
      code: 409,
      reason: `stale config: ${file} failed to read (${reason}); fix that file, then start again`,
    };
  }
  if (row.port === null) {
    const reason = `no port: set projects["${row.name}"].port in ${row.install}/.xenomoon.json`;
    return { ok: false, code: 409, reason };
  }
  const { self, peers } = await look(snapshot, row, rows);
  if (self?.state === "on") return { ok: true, code: 200, state: "on", noop: true };
  const unclear = refuseUnclear(self);
  if (unclear) return unclear;
  const holder = peers.find((p) => p.state === "on");
  if (holder)
    return { ok: false, code: 409, reason: `port ${row.port} in use by row ${holder.id}` };
  const result = await run(`${row.install}/start_server`, [row.project], {
    cwd: row.install,
    env: envFor(row),
  });
  if (result.status === 0) return { ok: true, code: 200, state: "on" };
  if (result.status === 3)
    return { ok: false, code: 503, reason: "lsof missing", tail: tailOf(result) };
  return {
    ok: false,
    code: 502,
    reason: `start_server exit ${result.status}`,
    tail: tailOf(result),
  };
}

/** Stop is allowed on a stale row on purpose: a running server must stay stoppable when its config
 * breaks, so it uses the cached port from the last good copy.
 * @param {Run} run @param {Snapshot} snapshot @param {HubRow} row @param {HubRow[]} rows
 * @returns {Promise<OpResult>} */
async function doStop(run, snapshot, row, rows) {
  const { self } = await look(snapshot, row, rows);
  if (self?.state === "off" || self?.state === "unbound") {
    return { ok: true, code: 200, state: "off", noop: true };
  }
  const unclear = refuseUnclear(self);
  if (unclear) return unclear;
  const env = { ...process.env, PORT: String(row.port) };
  const result = await run(`${row.install}/stop_server`, [], { cwd: row.install, env });
  if (result.status === 0) return { ok: true, code: 200, state: "off" };
  if (result.status === 3) {
    const reason = "stop_server could not tell";
    return { ok: false, code: 502, reason, state: "unknown", tail: tailOf(result) };
  }
  return {
    ok: false,
    code: 502,
    reason: `stop_server exit ${result.status}`,
    tail: tailOf(result),
  };
}

/** A start decides on the row as it is when its queued op begins, not when the request arrived: a
 * stop ahead of it may finish after the install file broke or the project left the map (#65).
 * Without `load` the given row and rows are used as they are.
 * @param {Load | undefined} load @param {HubRow} row @param {HubRow[]} rows
 * @returns {{ row: HubRow, rows: HubRow[] } | null} null when the row is gone */
function current(load, row, rows) {
  if (!load) return { row, rows };
  const { rows: fresh } = load();
  const now = fresh.find((r) => r.id === row.id);
  return now ? { row: now, rows: fresh } : null;
}

/** @param {Run} run @param {Snapshot} snapshot @param {Load | undefined} load @param {HubRow} row
 * @param {HubRow[]} rows @returns {Promise<OpResult>} */
async function startNow(run, snapshot, load, row, rows) {
  const now = current(load, row, rows);
  if (!now) return { ok: false, code: 404, reason: "unknown row" };
  return doStart(run, snapshot, now.row, now.rows);
}

/** Go idle or continue for one row (#168), on the row as it is when its queued op begins.
 * @param {typeof fetch} fetchImpl @param {Snapshot} snapshot @param {Load | undefined} load
 * @param {RelayKind} kind @param {HubRow} row @param {HubRow[]} rows @returns {Promise<RelayResult>} */
async function relayNow(fetchImpl, snapshot, load, kind, row, rows) {
  const now = current(load, row, rows);
  if (!now) return { ok: false, row: row.id, reason: "unknown row" };
  const { results, others } = await relayPort(fetchImpl, snapshot, kind, [now.row]);
  return (
    results[0] ?? { ok: false, row: row.id, reason: `not on (${others[0]?.state ?? "unknown"})` }
  );
}

/** start / stop for hub rows, serialized per port alone: one machine has one listener per port, and
 * two registry entries can alias one physical install (a symlink), so an install-based key would
 * let two starts on one port both read "off". The snapshot runs inside the serialized op. Stop does
 * not re-resolve: the row it was given carries the port the hub last saw the server on (the cached
 * one when stale), which is what finds a running server even after its project left the map.
 * Go idle and continue (lifecycle.relay.js) run in the same queue.
 * @param {{ run?: Run, snapshot?: Snapshot, load?: Load, fetchImpl?: typeof fetch }} [deps] */
export function makeLifecycle({
  run = defaultRun,
  snapshot = (rows) => aggregate(rows),
  load,
  fetchImpl = fetch,
} = {}) {
  /** @type {Map<string, Promise<unknown>>} */
  const tails = new Map();

  /** @template T @param {HubRow} row @param {() => Promise<T>} op @returns {Promise<T>} */
  function serialize(row, op) {
    const key = String(row.port);
    const prev = tails.get(key) ?? Promise.resolve();
    const next = prev.then(op, op);
    const settled = next.catch(() => undefined);
    tails.set(key, settled);
    void settled.then(() => {
      if (tails.get(key) === settled) tails.delete(key);
    });
    return next;
  }

  return {
    /** @param {HubRow} row @param {HubRow[]} rows @returns {Promise<OpResult>} */
    start: (row, rows) => serialize(row, () => startNow(run, snapshot, load, row, rows)),
    /** @param {HubRow} row @param {HubRow[]} rows @returns {Promise<OpResult>} */
    stop: (row, rows) => serialize(row, () => doStop(run, snapshot, row, rows)),
    /** @param {RelayKind} kind @param {HubRow} row @param {HubRow[]} rows @returns {Promise<RelayResult>} */
    relay: (kind, row, rows) =>
      serialize(row, () => relayNow(fetchImpl, snapshot, load, kind, row, rows)),
    /** Go idle or continue for every row that is on, read fresh now: one queued op per port; a row
     * read error or a failed snapshot is an error, never an empty success (F15).
     * @param {RelayKind} kind @returns {Promise<{ results: RelayRowResult[] }>} */
    relayAll: async (kind) => {
      if (!load) throw new Error("the hub has no row source");
      const { rows, errors } = load();
      const failed = discoveryError(errors);
      if (failed) throw failed;
      const parts = await Promise.all(
        byPort(rows).map((group) =>
          serialize(/** @type {HubRow} */ (group[0]), () =>
            relayPort(fetchImpl, snapshot, kind, group),
          ),
        ),
      );
      const names = new Map(rows.map((r) => [r.id, r.name]));
      const results = parts.flatMap((p) => p.results);
      return { results: results.map((r) => ({ ...r, name: names.get(r.row) ?? "" })) };
    },
    /** Keys with an operation in flight or queued (for tests). @returns {number} */
    busy: () => tails.size,
  };
}
