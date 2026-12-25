// `xenomoon idle` and `xenomoon continue`, the first and last step of an install. idle: every row not
// off at the start is a target for the whole run; go idle is re-sent to each target every poll until
// each one is on, paused and running 0, with no time limit. Any doubt (older hub or server, a gone row,
// a hub error) exits 2 naming it. continue: waits until the targets are on again, then needs ok per row.
// The targets pass from idle to continue in one file beside the hub's own files (~/.xenomoon/hub).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { OLDER_VERSION } from "../../lib/hub-rows.js";

export const POLL_MS = 3000;
// A result marks every pushed turn answered, so a turn queued behind it reads idle until its first message.
export const IDLE_CONFIRM_POLLS = 2;
const TIMEOUT_MS = 30000;
const STATUS = "/api/hub/status";
export const TARGETS_FILE = path.join(homedir(), ".xenomoon", "hub", "idle-targets.json");

/** @typedef {{ status: number, body: unknown }} Answer */
/** @typedef {(method: "GET" | "POST", route: string) => Promise<Answer>} Request */
/** @typedef {{ id: string, name: string }} Target */
/** @typedef {{ id: string, name?: unknown, state: string, paused?: unknown, running?: unknown, idleSupported?: unknown, status?: unknown }} Row */
/** @typedef {{ read: () => Target[] | null, write: (targets: Target[]) => void, clear: () => void }} TargetStore */
/**
 * @typedef {{
 *   request: Request,
 *   sleep: (ms: number) => Promise<unknown>,
 *   log: (line: string) => void,
 *   env: Record<string, string | undefined>,
 *   store: TargetStore,
 * }} IdleDeps
 */

/** An exit with its code and the one sentence that says why. */
class Stop extends Error {
  /** @param {number} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === "object" && v !== null;
/** @param {unknown} err @returns {string} */
const why = (err) => (err instanceof Error ? err.message : String(err));
/** @param {Row} row @returns {string} */
const nameOf = (row) => (typeof row.name === "string" && row.name ? row.name : row.id);
/** @param {Target[]} targets @returns {string} */
const names = (targets) => targets.map((t) => t.name).join(", ");
/** @param {string} id @param {"idle" | "continue"} action @returns {string} */
const rowRoute = (id, action) => `/api/hub/rows/${encodeURIComponent(id)}/${action}`;

/** The hub's requests: no Origin, the hub's own Host (server.js guardError), a JSON answer or null.
 * @param {number} port @param {typeof fetch} [fetchImpl] @returns {Request} */
export function makeRequest(port, fetchImpl = fetch) {
  return async (method, route) => {
    const res = await fetchImpl(`http://127.0.0.1:${port}${route}`, {
      method,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    /** @type {unknown} */
    let body;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body };
  };
}

/** The targets file; an unreadable file, a wrong shape or any invalid entry reads as none (the whole
 * file is refused, never filtered: a dropped entry would leave a project paused).
 * @param {string} [file] @returns {TargetStore} */
export function fileStore(file = TARGETS_FILE) {
  return {
    read: () => {
      try {
        /** @type {unknown} */
        const parsed = JSON.parse(readFileSync(file, "utf8"));
        /** @type {unknown} */
        const list = isObject(parsed) ? parsed.targets : null;
        if (!Array.isArray(list)) return null;
        /** @type {unknown[]} */
        const items = list;
        const valid = items.every(
          (t) => isObject(t) && typeof t.id === "string" && typeof t.name === "string",
        );
        return valid ? /** @type {Target[]} */ (items) : null;
      } catch {
        return null;
      }
    },
    write: (targets) => {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(
        file,
        `${JSON.stringify({ at: new Date().toISOString(), targets }, null, 2)}\n`,
      );
    },
    clear: () => {
      rmSync(file, { force: true });
    },
  };
}

/** The real request, sleep, log, env and file for the CLI. @param {number} port @returns {IdleDeps} */
export function cliDeps(port) {
  return {
    request: makeRequest(port),
    sleep: (ms) => delay(ms),
    log: console.log,
    env: process.env,
    store: fileStore(),
  };
}

/** The hub's rows, read once; any failed, unreadable or incomplete read is an exit 2 (never "all idle").
 * @param {Request} request @returns {Promise<Row[]>} */
async function readRows(request) {
  /** @type {Answer} */
  let ans;
  try {
    ans = await request("GET", STATUS);
  } catch (err) {
    throw new Stop(
      2,
      `the hub cannot be reached (${why(err)}); is it running? Nothing is safe yet.`,
    );
  }
  if (ans.status !== 200) throw new Stop(2, `the hub answered HTTP ${ans.status} on ${STATUS}.`);
  const body = isObject(ans.body) ? ans.body : {};
  const { errors, rows } = body;
  const ok =
    Array.isArray(errors) &&
    Array.isArray(rows) &&
    rows.every((r) => isObject(r) && typeof r.id === "string" && typeof r.state === "string");
  if (!ok) throw new Stop(2, `unreadable answer from the hub on ${STATUS}.`);
  if (errors.length) {
    throw new Stop(
      2,
      `the hub could not read every project list (${errors.length} error(s), see \`xenomoon hub\`); fix them, then run again.`,
    );
  }
  /** @type {unknown[]} */
  const list = rows;
  return /** @type {Row[]} */ (list);
}

/** A 404 on a row route: the row is gone, or the hub has no such route (older hub).
 * @param {Answer} ans @param {Target} target @param {string} route @returns {Stop} */
function notFound(ans, target, route) {
  const error = isObject(ans.body) ? ans.body.error : null;
  if (error === "unknown row")
    return new Stop(2, `a project is gone from the hub: ${target.name}.`);
  return new Stop(
    2,
    `the hub is older and has no ${route} (HTTP 404); drain by hand, not with this command.`,
  );
}

/** One row POST; an unreachable hub or a 404 stops the run, any other answer is returned.
 * @param {Request} request @param {Target} target @param {"idle" | "continue"} action
 * @returns {Promise<Answer>} */
async function postRow(request, target, action) {
  const route = rowRoute(target.id, action);
  /** @type {Answer} */
  let ans;
  try {
    ans = await request("POST", route);
  } catch (err) {
    throw new Stop(2, `the hub cannot be reached on ${route} (${why(err)}).`);
  }
  if (ans.status === 404) throw notFound(ans, target, route);
  return ans;
}

/** Check a go idle answer: HTTP 200 with `ok: true`, or `ok: false` and a reason (a refusal such as
 * a held or not-on row, waited on). An older project server, any other status or an unreadable body
 * stops the run naming the row: a later status read never overrides a failed send.
 * @param {Answer} ans @param {Target} target */
function checkIdleAnswer(ans, target) {
  const body = isObject(ans.body) ? ans.body : null;
  if (ans.status !== 200) {
    throw new Stop(2, `go idle failed for ${target.name}: the hub answered HTTP ${ans.status}.`);
  }
  if (body?.ok === true) return;
  if (body?.ok !== false || typeof body.reason !== "string") {
    throw new Stop(2, `go idle failed for ${target.name}: unreadable answer from the hub.`);
  }
  if (body.reason === OLDER_VERSION) {
    throw new Stop(2, `not safe to install; project server too old for go idle: ${target.name}.`);
  }
}

/** Why a target row is not idle yet, or null when it is on, paused and running 0.
 * @param {Row} row @returns {string | null} */
function notIdle(row) {
  if (row.state !== "on") return row.state;
  if (row.paused !== true) return row.paused === false ? "not paused yet" : "state unknown";
  if (row.running === 0) return null;
  if (typeof row.running !== "number") return "state unknown";
  // A turn blocked on a card still counts as running: name what ends the wait.
  const card = isObject(row.status) && row.status.cardOpen === true;
  return `${row.running} running${card ? ", waiting for your answer on a card" : ""}`;
}

/** The targets that still wait, after the exits: a gone target, an older hub (an on row without
 * `idleSupported`) or an older project server (`idleSupported: false`), each named.
 * @param {Target[]} targets @param {Row[]} rows @returns {string[]} */
function stillWaiting(targets, rows) {
  /** @type {string[]} */
  const gone = [];
  /** @type {string[]} */
  const older = [];
  /** @type {string[]} */
  const waiting = [];
  let olderHub = false;
  for (const t of targets) {
    const row = rows.find((r) => r.id === t.id);
    if (!row) gone.push(t.name);
    else if (row.state === "on" && !("idleSupported" in row)) olderHub = true;
    else if (row.idleSupported === false) older.push(t.name);
    else {
      const reason = notIdle(row);
      if (reason) waiting.push(`${t.name} (${reason})`);
    }
  }
  if (olderHub) throw new Stop(2, "the hub is older and has no go idle; drain by hand.");
  const fatal = [
    ...(gone.length ? [`gone from the hub: ${gone.join(", ")}`] : []),
    ...(older.length ? [`project server too old for go idle: ${older.join(", ")}`] : []),
  ];
  if (fatal.length) throw new Stop(2, `not safe to install; ${fatal.join("; ")}.`);
  return waiting;
}

/** @param {(line: string) => void} log @param {() => Promise<number>} body @returns {Promise<number>} */
async function exitCode(log, body) {
  try {
    return await body();
  } catch (err) {
    if (!(err instanceof Stop)) throw err;
    log(err.message);
    return err.code;
  }
}

/** `xenomoon idle`: 0 when every target is idle (or none is on), 2 when it is refused or not safe.
 * @param {IdleDeps} deps @returns {Promise<number>} */
export function runIdle({ request, sleep, log, env, store }) {
  return exitCode(log, async () => {
    if (env.XENOMOON_PROJECT_SESSION === "1") {
      throw new Stop(
        2,
        "xenomoon idle refuses inside a project session: run it from a terminal outside the hub.",
      );
    }
    const start = await readRows(request);
    // An unbound row has no port: it has no server to drain and can never be on.
    const targets = start
      .filter((r) => r.state !== "off" && r.state !== "unbound")
      .map((r) => ({ id: r.id, name: nameOf(r) }));
    store.write(targets);
    if (!targets.length) {
      log("no project is on: safe to install.");
      return 0;
    }
    let idlePolls = 0;
    for (;;) {
      for (const t of targets) checkIdleAnswer(await postRow(request, t, "idle"), t);
      const waiting = stillWaiting(targets, await readRows(request));
      idlePolls = waiting.length ? 0 : idlePolls + 1;
      if (idlePolls >= IDLE_CONFIRM_POLLS) {
        log(`all idle, safe to install: ${names(targets)}`);
        return 0;
      }
      if (waiting.length) {
        log(`pausing: ${waiting.length} of ${targets.length} not idle yet: ${waiting.join(", ")}`);
      }
      await sleep(POLL_MS);
    }
  });
}

/** `xenomoon continue`: waits until each target of the last idle is on, then continues each one;
 * 0 when every row answered ok, 1 naming the rows that did not, 2 when the hub fails.
 * @param {IdleDeps} deps @returns {Promise<number>} */
export function runContinue({ request, sleep, log, store }) {
  return exitCode(log, async () => {
    const targets = store.read();
    if (!targets) {
      throw new Stop(
        2,
        "no readable target list from `xenomoon idle` (missing or invalid; it is kept); continue each project from the hub.",
      );
    }
    for (;;) {
      const rows = await readRows(request);
      const gone = targets.filter((t) => !rows.some((r) => r.id === t.id));
      if (gone.length) throw new Stop(2, `gone from the hub: ${names(gone)}.`);
      const starting = targets.filter((t) => rows.find((r) => r.id === t.id)?.state !== "on");
      if (!starting.length) break;
      log(`waiting for ${starting.length} of ${targets.length} to be on: ${names(starting)}`);
      await sleep(POLL_MS);
    }
    /** @type {string[]} */
    const failed = [];
    for (const t of targets) {
      const ans = await postRow(request, t, "continue");
      const body = isObject(ans.body) ? ans.body : {};
      if (ans.status !== 200 || body.ok !== true) {
        const reason = typeof body.reason === "string" ? body.reason : `HTTP ${ans.status}`;
        failed.push(`${t.name} (${reason})`);
      }
    }
    if (failed.length) {
      throw new Stop(
        1,
        `continue was not confirmed for: ${failed.join(", ")}; continue them from the hub.`,
      );
    }
    store.clear();
    log(targets.length ? `continued: ${names(targets)}` : "no project to continue.");
    return 0;
  });
}
