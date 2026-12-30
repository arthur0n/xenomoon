// The hub's own HTTP surface: GET /api/hub/status, /stream (the same rows as events), /ping (the second
// hub's probe), /mac-check (the last Mac check's report, mac-check.js), POST /api/hub/rows/<id>/start|stop|idle|continue, /api/hub/idle|continue (every on
// row, lifecycle.relay.js) and /rows/<id>/sessions/<key>/stop (session-stop.js);
// any other GET outside /api/ is a file of the built page (page.js, from `distDir`). Every GET and POST
// is refused unless Host is the hub's own and Origin is absent or the hub's own (guardError), so another
// local page cannot read or drive the hub. Ids resolve only through load().rows; one feed.
import http from "node:http";
import { makeStatusStream } from "../../core/http/status-stream.js";
import { appPaths, readBuildId } from "../../core/app-build.js";
import { sendPageFile } from "../../core/http/page-file.js";
import { makeWatcher } from "./watcher.js";
import { stopRowSession } from "./session-stop.js";
import { idleOf } from "../../../lib/hub-rows.js";

/** @typedef {import("./rows.js").HubRow} HubRow */
/** @typedef {import("./rows.js").HubError} HubError */
/** @typedef {import("./lifecycle.js").OpResult} OpResult */
/** @typedef {import("./lifecycle.js").RelayKind} RelayKind */
/** @typedef {import("./lifecycle.js").RelayResult} RelayResult */
/** @typedef {import("./lifecycle.js").RelayRowResult} RelayRowResult */
/** @typedef {import("./status.js").HubRowStatus} HubRowStatus */
/** @typedef {import("./watcher.js").WatchEntry} WatchEntry */
/** @typedef {import("./status.js").ProbeResult} ProbeResult */
/** @typedef {import("node:http").IncomingMessage} Req */
/** @typedef {import("node:http").ServerResponse} Res */
/** A row as status and stream show it; `watch` is set on an "on" row whose project has no stream.
 * `paused`, `running` and `idleSupported` are the go idle facts (#168, idleOf in ui/lib/hub-rows.js).
 * @typedef {HubRowStatus & { watch?: "no-stream", paused?: boolean | null, running?: number | null, idleSupported?: boolean | null }} HubViewRow */
/** `buildId` is the app build the hub serves (readBuildId; null with no built dist): the hub tab
 * reloads itself once when it changes (#192). `macCheck` is the last Mac check (#260), null when
 * there is none (its time is `checkedAt`: hubChangeKey drops every `at`).
 * @typedef {{ rows: HubViewRow[], errors: HubError[], at: string, buildId: string | null, macCheck: import("./mac-check.js").MacCheckView | null }} HubView */
/**
 * @typedef {{
 *   start: () => Promise<void>,
 *   refresh: () => Promise<void>,
 *   ready: () => Promise<boolean>,
 *   view: () => HubView,
 *   subscribe: (listener: () => void) => () => void,
 *   stop: () => void,
 * }} HubFeed
 */
/** @typedef {{ handle: (req: Req, res: Res) => void, closeAll: () => void }} HubStream */
/**
 * @typedef {{
 *   load: () => { rows: HubRow[], errors: HubError[] },
 *   feed: HubFeed,
 *   stream: HubStream,
 *   lifecycle: {
 *     start: (row: HubRow, rows: HubRow[]) => Promise<OpResult>,
 *     stop: (row: HubRow, rows: HubRow[]) => Promise<OpResult>,
 *     relay?: (kind: RelayKind, row: HubRow, rows: HubRow[]) => Promise<RelayResult>,
 *     relayAll?: (kind: RelayKind) => Promise<{ results: RelayRowResult[] }>,
 *   },
 *   ownHost: string,
 *   distDir?: string,
 *   macCheck?: { report: () => string | null },
 *   weeklyTest?: () => Promise<boolean>,
 *   probe?: (row: HubRow) => Promise<ProbeResult>,
 *   fetchImpl?: typeof fetch,
 * }} HubDeps
 */

const STATUS_PATH = "/api/hub/status";
const STREAM_PATH = "/api/hub/stream";
const PING_PATH = "/api/hub/ping";
const MAC_CHECK_PATH = "/api/hub/mac-check";
const ROW_ACTION = /^\/api\/hub\/rows\/([^/]+)\/(start|stop|idle|continue)$/;
const ALL_ACTION = /^\/api\/hub\/(idle|continue)$/;
const SESSION_STOP = /^\/api\/hub\/rows\/([^/]+)\/sessions\/([^/]+)\/stop$/;
const WEEKLY_TEST_PATH = "/api/hub/weekly-test-card";

/** An "on" row shows the watcher's live status in place of the probe's.
 * @param {HubRowStatus} row @param {WatchEntry | null} entry @returns {HubViewRow} */
function withEntry(row, entry) {
  if (row.state !== "on" || !entry) return row;
  return entry.kind === "stream"
    ? { ...row, status: entry.status }
    : { ...row, watch: "no-stream" };
}

/** The row as shown, with its go idle facts beside it. @param {HubViewRow} row @returns {HubViewRow} */
const withIdle = (row) => ({ ...row, ...idleOf(row) });

/**
 * The hub's one source of rows: the watcher's row source is load + aggregate, kept as the latest
 * view; an "on" row carries the watcher's live status. Listeners hear every refresh and every
 * watcher change (the stream drops the ones that change nothing). `onRowChange` hears each entry
 * the watcher stores or drops, after the page listeners; its throw or rejection is swallowed.
 * `buildId` reads the served build id per view (default readBuildId); `macCheck` the last Mac check
 * (default none).
 * @param {{
 *   load: () => { rows: HubRow[], errors: HubError[] },
 *   aggregate: (rows: HubRow[]) => Promise<{ rows: HubRowStatus[], at: string }>,
 *   intervalMs?: number,
 *   noStreamRetryTicks?: number,
 *   onRowChange?: (id: string, entry: WatchEntry | null) => unknown,
 *   buildId?: () => string | null,
 *   macCheck?: () => import("./mac-check.js").MacCheckView | null,
 * }} options
 * @returns {HubFeed} */
export function makeHubFeed({
  load,
  aggregate,
  intervalMs,
  noStreamRetryTicks,
  onRowChange,
  buildId = () => readBuildId(),
  macCheck = () => null,
}) {
  /** @type {{ rows: HubRowStatus[], errors: HubError[], at: string } | null} */
  let latest = null;
  /** @type {unknown} */
  let failure = null;
  /** @type {Set<() => void>} */
  const listeners = new Set();
  const notify = () => {
    for (const l of [...listeners]) l();
  };
  const rows = async () => {
    try {
      const { rows: loaded, errors } = load();
      const { rows: withStates, at } = await aggregate(loaded);
      latest = { rows: withStates, errors, at };
      failure = null;
      notify();
      return withStates;
    } catch (err) {
      failure = err;
      throw err;
    }
  };
  const watcher = makeWatcher({
    rows,
    ...(intervalMs !== undefined ? { intervalMs } : {}),
    ...(noStreamRetryTicks !== undefined ? { noStreamRetryTicks } : {}),
  });
  const offWatcher = watcher.onChange(notify);
  // The watcher catches a throw but ignores a returned promise: its rejection is caught here.
  const offRow = onRowChange
    ? watcher.onChange((id, entry) => {
        void Promise.resolve(onRowChange(id, entry)).catch(() => {});
      })
    : () => {};
  let stopped = false;
  /** @type {() => void} */
  let markStopped = () => {};
  /** @type {Promise<false>} */
  const stopping = new Promise((resolve) => {
    markStopped = () => {
      resolve(false);
    };
  });
  return {
    start: watcher.start,
    refresh: watcher.refresh,
    // false once stop ran, also for a wait already in progress (a first read may never finish).
    ready: () => {
      if (stopped) return Promise.resolve(false);
      if (latest) return Promise.resolve(true);
      return Promise.race([watcher.refresh().then(() => !stopped), stopping]);
    },
    view: () => {
      if (!latest) {
        throw failure instanceof Error ? failure : new Error("hub rows not read yet");
      }
      return {
        ...latest,
        rows: latest.rows.map((r) => withIdle(withEntry(r, watcher.get(r)))),
        buildId: buildId(),
        macCheck: macCheck(),
      };
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    stop: () => {
      stopped = true;
      markStopped();
      watcher.stop();
      offWatcher();
      offRow();
      listeners.clear();
    },
  };
}

/** Every `at` (the view's and each status's) is a timestamp, never a change.
 * @param {unknown} view @returns {string} */
export function hubChangeKey(view) {
  return JSON.stringify(view, (key, /** @type {unknown} */ value) =>
    key === "at" ? undefined : value,
  );
}

/** The hub rows as server-sent events, through the repo's one SSE helper.
 * @param {HubFeed} feed @returns {HubStream} */
export function makeHubStream(feed) {
  return makeStatusStream({
    payload: feed.view,
    subscribe: feed.subscribe,
    changeKey: hubChangeKey,
  });
}

/** Stop the watcher, the notifier and the Mac check (and its running command), end every open
 * stream response, then wait for the server to close.
 * @param {{ server: import("node:http").Server, feed: HubFeed, stream: HubStream, notifier?: { stop: () => void }, macCheck?: { stop: () => void } }} parts
 * @returns {Promise<void>} */
export function closeHub({ server, feed, stream, notifier, macCheck }) {
  feed.stop();
  notifier?.stop();
  macCheck?.stop();
  stream.closeAll();
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

/** @param {Res} res @param {number} code @param {unknown} body @param {Record<string, string>} [extra] */
function sendJson(res, code, body, extra = {}) {
  res.writeHead(code, { "content-type": "application/json", ...extra });
  res.end(JSON.stringify(body));
}

/** The hub's one Host/Origin rule, for every GET and for start/stop.
 * @param {Req} req @param {string} ownHost @returns {string | null} the refusal, or null */
function guardError(req, ownHost) {
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== `http://${ownHost}`) return "forbidden origin";
  if (req.headers.host !== ownHost) return "forbidden host";
  return null;
}

/** @param {HubDeps} deps @param {Req} req @param {Res} res @param {string} pathname */
async function sendAction(deps, req, res, pathname) {
  const match = ROW_ACTION.exec(pathname);
  if (!match) {
    sendJson(res, 404, { error: "not found" });
    return;
  }
  const refusal = guardError(req, deps.ownHost);
  if (refusal) {
    sendJson(res, 403, { error: refusal });
    return;
  }
  const id = decodeURIComponent(match[1] ?? "");
  const { rows } = deps.load();
  const row = rows.find((r) => r.id === id);
  if (!row) {
    sendJson(res, 404, { error: "unknown row" });
    return;
  }
  const kind = match[2];
  if (kind === "idle" || kind === "continue") {
    await sendRelay(deps, res, () => deps.lifecycle.relay?.(kind, row, rows));
    return;
  }
  const result =
    kind === "start" ? await deps.lifecycle.start(row, rows) : await deps.lifecycle.stop(row, rows);
  sendJson(res, result.code, result);
}

/** Go idle or continue (#168): the relay's answer with 200 (its `ok` says how it went), the feed
 * refreshed after it; a hub without the relay answers 404, a failed read of the rows 500 (F15).
 * @param {HubDeps} deps @param {Res} res @param {() => Promise<unknown> | undefined} relay */
async function sendRelay(deps, res, relay) {
  const answer = relay();
  if (!answer) {
    sendJson(res, 404, { error: "not found" });
    return;
  }
  const body = await answer;
  await deps.feed.refresh().catch(() => {});
  sendJson(res, 200, body);
}

/** POST /api/hub/idle|continue: every row that is on. @param {HubDeps} deps @param {Req} req
 * @param {Res} res @param {RelayKind} kind */
async function sendAll(deps, req, res, kind) {
  const refusal = guardError(req, deps.ownHost);
  if (refusal) {
    sendJson(res, 403, { error: refusal });
    return;
  }
  await sendRelay(deps, res, () => deps.lifecycle.relayAll?.(kind));
}

/** POST /api/hub/weekly-test-card (#326 F14): the hub makes its one fixed test card (one fake
 * hole); the body is never read. 404 without weekly cards. @param {HubDeps} deps @param {Req} req
 * @param {Res} res */
async function sendWeeklyTest(deps, req, res) {
  const refusal = guardError(req, deps.ownHost);
  if (refusal) {
    sendJson(res, 403, { error: refusal });
    return;
  }
  if (!deps.weeklyTest) {
    sendJson(res, 404, { error: "no weekly cards in this hub" });
    return;
  }
  sendJson(res, 200, { made: await deps.weeklyTest() });
}

/** A path part decoded, or null for a malformed percent-escape.
 * @param {string} part @returns {string | null} */
function decodePart(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

/** Stop one session of a row's project: guard first, then the row, then session-stop.js; an accepted
 * stop refreshes the feed (a refresh failure does not change the answer).
 * @param {HubDeps} deps @param {Req} req @param {Res} res @param {RegExpExecArray} match */
async function sendSessionStop(deps, req, res, match) {
  const refusal = guardError(req, deps.ownHost);
  if (refusal) {
    sendJson(res, 403, { error: refusal });
    return;
  }
  const id = decodePart(match[1] ?? "");
  const key = decodePart(match[2] ?? "");
  const row = id === null ? undefined : deps.load().rows.find((r) => r.id === id);
  if (!row || key === null) {
    sendJson(res, 404, { error: row ? "not found" : "unknown row" });
    return;
  }
  const result = await stopRowSession(row, key, {
    ...(deps.probe ? { probe: deps.probe } : {}),
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
  });
  if (result.ok) await deps.feed.refresh().catch(() => {});
  sendJson(res, result.code, result);
}

/** The last Mac check's report as plain text, never cached nor sniffed; 404 when there is none.
 * @param {HubDeps} deps @param {Res} res */
function sendMacCheck(deps, res) {
  const report = deps.macCheck?.report() ?? null;
  if (report === null) {
    sendJson(res, 404, { error: "no Mac check report" });
    return;
  }
  res.writeHead(200, {
    "content-type": "text/plain; charset=utf-8",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  res.end(report);
}

/** Every GET passes the guard first. @param {HubDeps} deps @param {Req} req @param {Res} res @param {string} pathname */
async function sendGet(deps, req, res, pathname) {
  const refusal = guardError(req, deps.ownHost);
  if (refusal) {
    sendJson(res, 403, { error: refusal });
    return;
  }
  if (!pathname.startsWith("/api/")) {
    await sendPageFile(res, deps.distDir ?? appPaths().distDir, pathname);
    return;
  }
  if (pathname === PING_PATH) {
    sendJson(res, 200, { hub: true, pid: process.pid });
    return;
  }
  if (pathname === MAC_CHECK_PATH) {
    sendMacCheck(deps, res);
    return;
  }
  if (pathname !== STATUS_PATH && pathname !== STREAM_PATH) {
    sendJson(res, 404, { error: "not found" });
    return;
  }
  if (!(await deps.feed.ready())) {
    sendJson(res, 503, { error: "hub is shutting down" });
    return;
  }
  const view = deps.feed.view(); // throws (500) before any stream header when no rows were read
  if (pathname === STATUS_PATH) sendJson(res, 200, view);
  else deps.stream.handle(req, res);
}

/** @param {HubDeps} deps @param {Req} req @param {Res} res */
async function route(deps, req, res) {
  // Match the pathname only, so a cache-busting `?t=…` still reaches the route.
  const pathname = (req.url ?? "").split("?")[0] ?? "";
  if (req.method === "GET") {
    await sendGet(deps, req, res, pathname);
    return;
  }
  const sessionStop = req.method === "POST" ? SESSION_STOP.exec(pathname) : null;
  if (sessionStop) {
    await sendSessionStop(deps, req, res, sessionStop);
    return;
  }
  if (req.method === "POST" && pathname === WEEKLY_TEST_PATH) {
    await sendWeeklyTest(deps, req, res);
    return;
  }
  const all = req.method === "POST" ? ALL_ACTION.exec(pathname) : null;
  if (all) {
    await sendAll(deps, req, res, all[1] === "idle" ? "idle" : "continue");
    return;
  }
  if (req.method === "POST") {
    await sendAction(deps, req, res, pathname);
    return;
  }
  sendJson(res, 405, { error: "method not allowed" }, { allow: "GET, POST" });
}

/** @param {HubDeps} deps @returns {(req: Req, res: Res) => void} */
export function makeHubHandler(deps) {
  return (req, res) => {
    route(deps, req, res).catch((/** @type {unknown} */ err) => {
      const message = err instanceof Error ? err.message : String(err);
      if (res.headersSent) {
        res.end();
        return;
      }
      sendJson(res, 500, { error: message });
    });
  };
}

/**
 * Listen on host:port; resolves on `listening`, rejects on the first `error` (EADDRINUSE included).
 * @param {{ handler: (req: Req, res: Res) => void, host?: string, port: number }} options
 * @returns {Promise<{ server: import("node:http").Server, address: string }>} */
export function startHubServer({ handler, host = "127.0.0.1", port }) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once("error", reject);
    server.once("listening", () => {
      server.off("error", reject);
      const addr = /** @type {import("node:net").AddressInfo} */ (server.address());
      resolve({ server, address: `http://${host}:${addr.port}` });
    });
    server.listen(port, host);
  });
}
