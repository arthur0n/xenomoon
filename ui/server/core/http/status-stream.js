// The live status stream (#92): the `/api/status` snapshot as Server-Sent Events, so the hub hears
// a change instead of polling. One event at connect, then one per real change (`state`, `sessions`,
// `lastLine`, `activity`, `since`, `waitingKey`, `paused`, `running`, `openKey`, a `sessionList` entry or the `alerts` keys; the `at` timestamp alone is not a change). The payload source and the change
// subscription come in as deps, so a test drives it with no config or env; `changeKey` overrides it.
// A change made by time alone (working → stuck, #130) has no event: a timer re-reads the status
// every RECHECK_MS while a stream is open and sends only what differs from the last event sent.
import { redactFor } from "./status-redact.js";

/** @typedef {import("node:http").IncomingMessage} Req */
/** @typedef {import("node:http").ServerResponse} Res */
/** @typedef {{
 *   payload: () => unknown,
 *   subscribe: (listener: () => void) => () => void,
 *   changeKey?: (view: unknown) => string,
 * }} StatusStreamDeps */
/** @typedef {{ res: Res, send: () => void, release: () => void }} StreamConn */

/** How often an open stream re-reads the status for a change that no event announces. */
export const RECHECK_MS = 60 * 1000;

const SSE_HEADERS = Object.freeze({
  "content-type": "text/event-stream",
  "cache-control": "no-store",
  connection: "keep-alive",
});

/** The project fields whose change is worth an event, as one comparable string.
 * @param {unknown} view @returns {string} */
export function projectChangeKey(view) {
  const v = /** @type {Record<string, unknown>} */ (view ?? {});
  // Each session's own fields, so a change in one session alone is an event (#156); its held
  // issues (#271) only when present, so an entry with none keeps the key it had before.
  const list = /** @type {Record<string, unknown>[]} */ (
    Array.isArray(v.sessionList) ? v.sessionList : []
  ).map((e) => [
    e.key,
    e.id,
    e.state,
    e.lastLine,
    e.activity,
    e.waiting,
    ...(e.issues === undefined ? [] : [e.issues]),
  ]);
  // The pause and the running count (#168) and the row Open target (#192): a change of one alone is an event.
  const own = [v.state, v.sessions, v.lastLine, v.activity, v.since, v.waitingKey, list];
  // The alert keys (#216): a new board question or ASYNC TODO alone is an event.
  const alerts = /** @type {{ key?: unknown }[]} */ (Array.isArray(v.alerts) ? v.alerts : []).map(
    (a) => a.key,
  );
  return JSON.stringify([...own, v.paused, v.running, v.openKey, alerts]);
}

/** `changeKey` builds the comparable string from a connection's view; it decides "changed".
 * @param {StatusStreamDeps} deps @returns {{ handle: (req: Req, res: Res) => void, closeAll: () => void }} */
export function makeStatusStream({ payload, subscribe, changeKey = projectChangeKey }) {
  /** @type {Set<StreamConn>} */
  const open = new Set();
  // Set by closeAll, never cleared: a request handled after it would stay open past the close.
  let closed = false;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let recheck;

  /** Runs only while a stream is open, and never keeps the process alive. */
  const syncRecheck = () => {
    if (open.size > 0 && !recheck) {
      recheck = setInterval(() => {
        for (const conn of [...open]) conn.send();
      }, RECHECK_MS);
      recheck.unref();
    } else if (open.size === 0 && recheck) {
      clearInterval(recheck);
      recheck = undefined;
    }
  };

  /** Leaves the open set once; the set membership is what makes close + closeAll safe together.
   * @param {StreamConn} conn */
  const drop = (conn) => {
    if (!open.delete(conn)) return;
    conn.release();
    syncRecheck();
  };

  /** @param {Req} req @param {Res} res */
  const handle = (req, res) => {
    if (closed) {
      res.writeHead(503, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "shutting down" }));
      return;
    }
    // A reader that left before this call (e.g. during an awaited first read) already had its
    // `close`; a listener added now never fires, so registering it would keep it forever (#93).
    if (res.destroyed) return;
    // Same rule as `/api/status`: any Origin, allowed or not, never receives `lastLine`.
    const view = () => redactFor(req.headers, payload());
    let lastKey = "";
    // Backpressure: once `write` returns false nothing more is queued for this reader. No queue
    // is kept either; on `drain` the status is read again, so only the latest one is sent.
    let blocked = false;
    const send = () => {
      if (blocked) return;
      const v = view();
      const key = changeKey(v);
      if (key === lastKey) return;
      lastKey = key;
      blocked = !res.write(`data: ${JSON.stringify(v)}\n\n`);
    };
    const onDrain = () => {
      blocked = false;
      send();
    };
    res.writeHead(200, SSE_HEADERS);
    res.on("drain", onDrain);
    const unsubscribe = subscribe(send);
    /** @type {StreamConn} */
    const conn = {
      res,
      send,
      release: () => {
        unsubscribe();
        res.off("drain", onDrain);
      },
    };
    open.add(conn);
    syncRecheck();
    res.on("close", () => {
      drop(conn);
    });
    send();
  };

  /** Ends every open response; from now on `handle` answers 503 and subscribes nothing. */
  const closeAll = () => {
    closed = true;
    for (const conn of [...open]) {
      drop(conn);
      conn.res.end();
    }
  };

  return { handle, closeAll };
}
