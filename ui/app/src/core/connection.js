// The project page's websocket: the behaviour of ui/client/core/websocket.js without its DOM calls.
// Every parsed server message goes to store.dispatch, then to an optional onMessage hook. Host, page
// query, WebSocket constructor and timer are injected; nothing connects until start(). On close it
// retries with backoff to `?resume=<id>`, then gives up with the old "ended — refresh" status.
import { parseJSON } from "../../../lib/json.js";

/** @typedef {import("../../../lib/types.js").ServerMsg} ServerMsg */
/** @typedef {import("./store.js").AppStore} AppStore */

export const MAX_RECONNECT_ATTEMPTS = 10;
export const MAX_BACKOFF_MS = 15_000;
const OPEN = 1; // WebSocket.OPEN

/**
 * The part of a WebSocket this module uses; the handlers take the DOM's events (lib.dom.d.ts
 * WebSocket), so the browser's WebSocket constructor fits `ConnectionDeps.WebSocket` as it is.
 * @typedef {object} SocketLike
 * @property {number} readyState
 * @property {(data: string) => void} send
 * @property {((ev: Event) => void) | null} onopen
 * @property {((ev: CloseEvent) => void) | null} onclose
 * @property {((ev: MessageEvent) => void) | null} onmessage
 * @property {((ev: Event) => void) | null} onerror
 */

/**
 * @typedef {object} ConnectionDeps
 * @property {Pick<AppStore, "getState" | "dispatch" | "markOpen" | "markClosed" | "markReconnecting" | "markEnded">} store
 * @property {string} host - e.g. `location.host`
 * @property {string} [search] - the page URL's query, read for `resume`
 * @property {new (url: string) => SocketLike} WebSocket
 * @property {(fn: () => void, ms: number) => unknown} [setTimeout]
 * @property {(msg: ServerMsg) => void} [onMessage] - runs after the store saw the message
 */

/** Backoff before retry number `n` (1-based). @param {number} n @returns {number} */
export const backoffMs = (n) => Math.min(1000 * 2 ** (n - 1), MAX_BACKOFF_MS);

/**
 * @param {ConnectionDeps} deps
 * @returns {{ start: () => void, send: (msg: object) => void, url: () => string }}
 */
export function makeConnection(deps) {
  const { store, host, onMessage } = deps;
  const later = deps.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const resumeId = new URLSearchParams(deps.search ?? "").get("resume");
  /** @type {SocketLike | null} */
  let ws = null;
  let attempts = 0;
  /** @type {object[]} */
  const outbox = [];

  const url = () => {
    const id = store.getState().session.id ?? resumeId;
    return `ws://${host}/${id ? `?resume=${encodeURIComponent(id)}` : ""}`;
  };

  const flush = () => {
    while (ws?.readyState === OPEN && outbox.length) ws.send(JSON.stringify(outbox.shift()));
  };

  /** @param {{ data: unknown }} ev */
  const receive = (ev) => {
    /** @type {ServerMsg} */
    let msg;
    try {
      msg = /** @type {ServerMsg} */ (parseJSON(ev.data));
    } catch {
      return; // malformed frame: nothing reaches the store
    }
    store.dispatch(msg);
    onMessage?.(msg);
  };

  const onClose = () => {
    store.markClosed();
    if (attempts < MAX_RECONNECT_ATTEMPTS) {
      attempts += 1;
      store.markReconnecting();
      later(connect, backoffMs(attempts));
    } else {
      store.markEnded();
    }
  };

  function connect() {
    const sock = new deps.WebSocket(url());
    ws = sock;
    sock.onopen = () => {
      attempts = 0;
      store.markOpen();
      flush();
    };
    sock.onmessage = receive;
    sock.onerror = () => {}; // always followed by close, where the retry lives
    sock.onclose = onClose;
  }

  return {
    start: () => {
      if (!ws) connect();
    },
    send: (msg) => {
      if (ws?.readyState === OPEN) ws.send(JSON.stringify(msg));
      else outbox.push(msg);
    },
    url,
  };
}
