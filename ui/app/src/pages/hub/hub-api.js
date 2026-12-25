// The hub page's one link to the hub (same origin, never a project server): the row stream with its
// own bounded reconnect, and start/stop/go idle/continue (of a row, of all rows, or a session's stop) as results in words. EventSource, fetch and timers are
// injected, so the tests run in Node with fakes.
import { isSessionKey } from "../../../../lib/hub-sessions.js";
import { isMacCheckView } from "../../../../lib/mac-check-view.js";

/** A hub row as the stream sends it; this module reads only id and state.
 * @typedef {{ id: string, state: string } & Record<string, unknown>} HubPageRow */
/** @typedef {"live" | "reconnecting"} HubConnection */
/** @typedef {import("../../../../lib/mac-check-view.js").MacCheckView} MacCheckView */
/** A hub view as parseView keeps it; `buildId` is the app build the hub serves (#192), absent when
 * the view has none; `macCheck` the last Mac check, absent when there is none or it is malformed.
 * @typedef {{ rows: HubPageRow[], errors: unknown[], buildId?: string, macCheck?: MacCheckView }} HubView */
/** @typedef {HubView & { connection: HubConnection }} HubSnapshot */
/** @typedef {{ ok: true } | { ok: false, reason: string }} RowResult */
/**
 * The part of EventSource this module uses.
 * @typedef {{
 *   onmessage: ((ev: MessageEvent) => void) | null,
 *   onerror: ((ev: Event) => void) | null,
 *   close: () => void,
 * }} StreamLike */
/** @typedef {new (url: string) => StreamLike} StreamCtor */
/** @typedef {{ set: (fn: () => void, ms: number) => unknown, clear: (handle: unknown) => void }} Timers */
/** @typedef {(url: string, init: { method: string, signal: AbortSignal }) => Promise<{ status: number, text: () => Promise<string> }>} FetchLike */
/**
 * @typedef {{
 *   EventSourceImpl?: StreamCtor,
 *   fetchImpl?: FetchLike,
 *   timers?: Timers,
 * }} HubApiDeps */

export const STREAM_URL = "/api/hub/stream";
export const RETRY_MIN_MS = 1000;
export const RETRY_MAX_MS = 15000;
/** A start can wait behind one op on its port (lifecycle.js serializes per port), and each op is a
 * status probe of up to 1.5 s (status.js:81) plus a script of up to 20 s (lifecycle.js:26,35). */
export const POST_TIMEOUT_MS = 45000;

/** The real clock; a test passes its own. @type {Timers} */
export const defaultTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => {
    clearTimeout(/** @type {number} */ (handle));
  },
};

/** The rows of one stream event (and its build id when it is a text), or null when the event is not
 * a hub view. @param {unknown} data @returns {HubView | null} */
export function parseView(data) {
  if (typeof data !== "string") return null;
  /** @type {unknown} */
  let view;
  try {
    view = JSON.parse(data);
  } catch {
    return null;
  }
  if (!view || typeof view !== "object") return null;
  const { rows, errors, buildId, macCheck } =
    /** @type {{ rows?: unknown, errors?: unknown, buildId?: unknown, macCheck?: unknown }} */ (
      view
    );
  if (!Array.isArray(rows)) return null;
  /** @type {unknown[]} */
  const list = rows;
  if (!list.every(isRow)) return null;
  /** @type {unknown[]} */
  const errorList = Array.isArray(errors) ? errors : [];
  return {
    rows: list,
    errors: errorList,
    ...(typeof buildId === "string" && buildId ? { buildId } : {}),
    ...(isMacCheckView(macCheck) ? { macCheck } : {}),
  };
}

/** @param {unknown} r @returns {r is HubPageRow} */
function isRow(r) {
  if (!r || typeof r !== "object") return false;
  const { id, state } = /** @type {{ id?: unknown, state?: unknown }} */ (r);
  return typeof id === "string" && typeof state === "string";
}

/** @param {unknown} body @param {number} status @returns {string} */
function reasonOf(body, status) {
  const b = /** @type {{ reason?: unknown, error?: unknown }} */ (body ?? {});
  if (typeof b.reason === "string" && b.reason) return b.reason;
  if (typeof b.error === "string" && b.error) return `the hub refused (${status}): ${b.error}`;
  return `the hub answered ${status}`;
}

/** A row POST's body: ok when the status is 2xx and the body says `ok: true`.
 * @param {unknown} body @param {number} status @returns {RowResult} */
function judgeRow(body, status) {
  const { ok: bodyOk } = /** @type {{ ok?: unknown }} */ (body ?? {});
  if (status >= 200 && status < 300 && bodyOk === true) return { ok: true };
  return { ok: false, reason: reasonOf(body, status) };
}

/** An all-rows POST's body (`{ results }`, #168): ok when every row's result is; else the rows that
 * are not, each with its reason. @param {unknown} body @param {number} status @returns {RowResult} */
function judgeAll(body, status) {
  const { results } = /** @type {{ results?: unknown }} */ (body ?? {});
  if (status < 200 || status >= 300 || !Array.isArray(results))
    return { ok: false, reason: reasonOf(body, status) };
  /** @type {{ name?: unknown, row?: unknown, ok?: unknown, reason?: unknown }[]} */
  const list = results;
  const failed = list.filter((r) => r.ok !== true);
  if (!failed.length) return { ok: true };
  /** @param {unknown} v @returns {string} */
  const text = (v) => (typeof v === "string" ? v : "");
  const words = failed.map((r) => `${text(r.name) || text(r.row)}: ${text(r.reason) || "refused"}`);
  return { ok: false, reason: words.join("; ") };
}

/** The answer to one POST, read in full; a network error or an abort is a reason in words.
 * @param {FetchLike} fetchImpl @param {string} url @param {AbortSignal} signal
 * @param {(body: unknown, status: number) => RowResult} [judge]
 * @returns {Promise<RowResult>} */
async function readAnswer(fetchImpl, url, signal, judge = judgeRow) {
  /** @type {{ status: number, text: () => Promise<string> }} */
  let res;
  /** @type {string} */
  let text;
  try {
    res = await fetchImpl(url, { method: "POST", signal });
    text = await res.text();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: `the hub could not be reached: ${message}` };
  }
  /** @type {unknown} */
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, reason: `the hub answered ${res.status} with something that is not JSON` };
  }
  return judge(body, res.status);
}

/** One hub POST (a start, a stop, a go idle, a continue, a session stop) under one deadline that
 * covers the request and the reading of its body: on expiry the request is aborted and the result is
 * a reason; the timer is cleared on every path. `url` is the hub path.
 * @param {FetchLike} fetchImpl @param {Timers} timers @param {string} url
 * @param {string} action the word the timeout reason uses
 * @param {(body: unknown, status: number) => RowResult} [judge] @returns {Promise<RowResult>} */
async function postHub(fetchImpl, timers, url, action, judge) {
  const controller = new AbortController();
  /** @type {unknown} */
  let handle = null;
  /** @type {Promise<null>} */
  const expired = new Promise((resolve) => {
    handle = timers.set(() => {
      controller.abort();
      resolve(null);
    }, POST_TIMEOUT_MS);
  });
  try {
    const got = await Promise.race([readAnswer(fetchImpl, url, controller.signal, judge), expired]);
    if (got) return got;
    return {
      ok: false,
      reason: `the hub did not answer the ${action} within ${Math.round(POST_TIMEOUT_MS / 1000)} s`,
    };
  } finally {
    timers.clear(handle);
  }
}

/**
 * The hub page's client. One object per page; `subscribe` may be called more than once.
 * @param {HubApiDeps} [deps]
 */
export function makeHubApi(deps = {}) {
  const timers = deps.timers ?? defaultTimers;

  /**
   * One stream subscription. Every `error` closes the EventSource and reconnects on our own timer
   * (1 s, doubling to 15 s, reset by a good event): the browser stops for good after a non-200
   * answer such as the 503 at shutdown, and its own retry after a drop would race ours.
   * @param {(snapshot: HubSnapshot) => void} listener
   * @returns {() => void} closes the subscription */
  const subscribe = (listener) => {
    const Ctor =
      deps.EventSourceImpl ?? /** @type {StreamCtor} */ (/** @type {unknown} */ (EventSource));
    /** @type {StreamLike | null} */
    let source = null;
    /** @type {unknown} */
    let timer = null;
    let delay = RETRY_MIN_MS;
    let closed = false;
    /** @type {HubView} */
    let last = { rows: [], errors: [] };

    const connect = () => {
      timer = null;
      const es = new Ctor(STREAM_URL);
      source = es;
      es.onmessage = (ev) => {
        const view = parseView(ev.data);
        if (closed || source !== es || !view) return;
        delay = RETRY_MIN_MS;
        last = view;
        listener({ ...view, connection: "live" });
      };
      es.onerror = () => {
        if (closed || source !== es) return;
        es.close();
        source = null;
        listener({ ...last, connection: "reconnecting" });
        timer = timers.set(connect, delay);
        delay = Math.min(delay * 2, RETRY_MAX_MS);
      };
    };
    connect();
    return () => {
      closed = true;
      source?.close();
      source = null;
      if (timer !== null) timers.clear(timer);
      timer = null;
    };
  };

  /** @param {string} path the part after `/api/hub/rows/` @param {string} action */
  const post = (path, action) =>
    postHub(deps.fetchImpl ?? fetch, timers, `/api/hub/rows/${path}`, action);
  /** Go idle or continue for one row (#168). @param {string} id @param {"idle" | "continue"} kind
   * @returns {Promise<RowResult>} */
  const pauseRow = (id, kind) =>
    post(`${encodeURIComponent(id)}/${kind}`, kind === "idle" ? "go idle" : "continue");
  /** Go idle or continue for every row that is on (#168). @param {"idle" | "continue"} kind
   * @returns {Promise<RowResult>} */
  const pauseAll = (kind) =>
    postHub(
      deps.fetchImpl ?? fetch,
      timers,
      `/api/hub/${kind}`,
      kind === "idle" ? "go idle" : "continue",
      judgeAll,
    );
  /** @param {string} id @returns {Promise<RowResult>} */
  const startRow = (id) => post(`${encodeURIComponent(id)}/start`, "start");
  /** @param {string} id @returns {Promise<RowResult>} */
  const stopRow = (id) => post(`${encodeURIComponent(id)}/stop`, "stop");
  /** Stops one session of a row's project server. @param {string} rowId @param {string} key
   * @returns {Promise<RowResult>} */
  const stopSession = (rowId, key) =>
    !isSessionKey(key)
      ? Promise.resolve({ ok: false, reason: "That session has already ended." })
      : post(`${encodeURIComponent(rowId)}/sessions/${encodeURIComponent(key)}/stop`, "stop");

  return { subscribe, startRow, stopRow, stopSession, pauseRow, pauseAll };
}
