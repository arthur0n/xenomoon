// The project page's websocket: one session socket with no DOM calls.
// Every parsed server message goes to store.dispatch, then to an optional onMessage hook. Host, page
// query, WebSocket constructor and timer are injected; nothing connects until start(). On close it
// retries with backoff to `?session=<key>&resume=<id>`, then keeps trying every 15 s with the
// "server away" status (#312); after a `session_closed` it neither reconnects nor sends anything (#156). Every connect
// sends `tab=<page id>`, and `takeover=1` until the session message came (#192).
// Each connection's first server message is `hello {buildId, boot}` (#132): until it is checked the
// outbox stays held, so nothing queued reaches a server that runs other code than this page. A
// differing build id (both strings) reloads the page once per server id (sessionStorage guard),
// and only once ?session=<key> is in the address, so the reload comes back to its session (#192).
// A card `reply` stays in the outbox until its `reply_result` arrives: each new connection sends it
// again after its hello is checked (the server's receipt answers a repeat with the first result and
// applies nothing twice), and it is never restamped, so a reply from an older boot gets "restarted".
// A reload would lose the in-memory outbox, so with unacknowledged replies held the differing hello
// first sends them on that connection (a plain `reply` any build understands) and reloads when each
// got its reply_result, or after RELOAD_WAIT_MS; other messages stay held meanwhile, also on any
// later connection (each later hello sends only the held replies until the reload).
import { parseJSON } from "../../../lib/json.js";

/** @typedef {import("../../../lib/types.js").ServerMsg} ServerMsg */
/** @typedef {import("./store.js").AppStore} AppStore */

export const MAX_RECONNECT_ATTEMPTS = 10;
export const MAX_BACKOFF_MS = 15_000;
const OPEN = 1; // WebSocket.OPEN
/** sessionStorage key: the server build id this page last reloaded for (the no-loop guard). */
export const RELOAD_GUARD_KEY = "xenomoon.reloadedFor";
/** The longest a pending reload waits for the reply_result of each held reply. */
export const RELOAD_WAIT_MS = 3_000;

/* global __XENOMOON_BUILD_ID__ -- declared in ./build-id.globals.js, defined by the Vite build */
/** The bundle's own build id; the name exists only inside a Vite bundle. @returns {string | null} */
const ownBuildId = () => (typeof __XENOMOON_BUILD_ID__ === "string" ? __XENOMOON_BUILD_ID__ : null);

/** @returns {Pick<Storage, "getItem" | "setItem"> | null} */
function browserSession() {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null; // storage blocked: no guard, so no reload
  }
}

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
 * @property {string | null} [buildId] - this page's build id; default `__XENOMOON_BUILD_ID__`
 * @property {() => void} [reload] - default `location.reload()`
 * @property {Pick<Storage, "getItem" | "setItem"> | null} [storage] - default sessionStorage
 * @property {string} [tabId] - this page load's id, sent as `tab`; default a new random id
 * @property {() => string} [address] - the page's current query; default `location.search`
 */

/** A new page id, once per page load (#192). @returns {string} */
const newTabId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** A card reply, held until its reply_result. @param {object} msg
 * @returns {msg is { type: "reply", id: unknown }} */
const isReply = (msg) => "type" in msg && msg.type === "reply";

/** Backoff before retry number `n` (1-based). @param {number} n @returns {number} */
export const backoffMs = (n) => Math.min(1000 * 2 ** (n - 1), MAX_BACKOFF_MS);

/**
 * True when the page must reload for this server build: both ids are strings, they differ, and the
 * page has not already reloaded for this server id (the guard is written before the reload).
 * @param {string | null} own @param {unknown} server
 * @param {Pick<Storage, "getItem" | "setItem"> | null} storage @returns {boolean}
 */
function shouldReload(own, server, storage) {
  if (typeof own !== "string" || typeof server !== "string" || own === server || !storage)
    return false;
  try {
    if (storage.getItem(RELOAD_GUARD_KEY) === server) return false;
    storage.setItem(RELOAD_GUARD_KEY, server);
    return true;
  } catch {
    return false; // no guard can be kept: never risk a reload loop
  }
}

/**
 * `boot()` is the boot of the latest checked hello (null before the first one).
 * @param {ConnectionDeps} deps
 * @returns {{ start: () => void, send: (msg: object) => void, url: () => string, boot: () => string | null }}
 */
export function makeConnection(deps) {
  const { store, host, onMessage } = deps;
  const later = deps.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const pageBuildId = deps.buildId === undefined ? ownBuildId() : deps.buildId;
  const reload =
    deps.reload ??
    (() => {
      globalThis.location.reload();
    });
  const storage = deps.storage === undefined ? browserSession() : deps.storage;
  const pageQuery = new URLSearchParams(deps.search ?? "");
  const resumeId = pageQuery.get("resume");
  const pageKey = pageQuery.get("session");
  const tabId = deps.tabId ?? newTabId();
  const address = deps.address ?? (() => globalThis.location?.search ?? "");
  let gotSession = false; // the session message came: later reconnects ask no takeover (#192)
  let reloadWanted = false; // a reload waits until ?session=<key> is in the address (#192)
  /** @type {SocketLike | null} */
  let ws = null;
  let closedForGood = false; // a `session_closed` came: no reconnect, nothing more is sent (#156)
  let attempts = 0;
  let helloChecked = false; // of the current socket; the outbox is held until it is true
  /** @type {string | null} */
  let boot = null;
  /** Queued messages in order; a reply keeps `sentOn` (the socket it last went out on) until acked.
   * @type {{ msg: object, sentOn?: SocketLike }[]} */
  let outbox = [];
  let reloadPending = false; // a differing hello was seen; the reload waits for the held replies
  let reloaded = false;

  const url = () => {
    const { id, key } = store.getState().session;
    const params = [
      ["session", key ?? pageKey],
      ["resume", id ?? resumeId],
      ["tab", tabId],
      ["takeover", gotSession ? null : "1"],
    ].flatMap(([name, value]) => (value ? [`${name}=${encodeURIComponent(value)}`] : []));
    return `ws://${host}/?${params.join("&")}`;
  };

  /** True when the address holds a session key, so a reload comes back to the same session. */
  const keyed = () => Boolean(new URLSearchParams(address()).get("session"));

  const flush = () => {
    const sock = ws;
    if (closedForGood || !helloChecked || sock?.readyState !== OPEN) return;
    for (const entry of outbox.filter((e) => e.sentOn !== sock)) {
      sock.send(JSON.stringify(entry.msg));
      if (isReply(entry.msg)) entry.sentOn = sock;
      else outbox = outbox.filter((e) => e !== entry);
    }
  };

  /** A reply_result acknowledges the held reply with its id: it leaves the outbox. @param {unknown} id */
  const acknowledge = (id) => {
    outbox = outbox.filter((e) => !(isReply(e.msg) && e.msg.id === id));
  };

  const reloadOnce = () => {
    if (reloaded || closedForGood) return; // a reload after session_closed could bring the session back
    if (!keyed()) {
      reloadWanted = true; // receive reloads once the session message wrote the key
      return;
    }
    reloaded = true;
    reload();
  };

  /** While a reload is pending, send each held reply not yet sent on the open socket. */
  const sendHeldReplies = () => {
    const sock = ws;
    if (sock?.readyState !== OPEN) return;
    for (const entry of outbox.filter((e) => isReply(e.msg) && e.sentOn !== sock)) {
      sock.send(JSON.stringify(entry.msg));
      entry.sentOn = sock;
    }
  };

  /** Reload now when no reply is held, else after the held replies are acknowledged (or the wait). */
  const reloadAfterReplies = () => {
    if (!outbox.some((e) => isReply(e.msg))) {
      reloadOnce();
      return;
    }
    reloadPending = true;
    sendHeldReplies();
    later(reloadOnce, RELOAD_WAIT_MS);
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
    if (msg.type === "hello") {
      // A reload is already scheduled (in memory, across reconnects): the guard key only records
      // that one was decided for a build id, so a later hello still sends the held replies alone.
      if (reloadPending) {
        sendHeldReplies();
        return;
      }
      if (shouldReload(pageBuildId, msg.buildId, storage)) {
        reloadAfterReplies();
        return; // other messages stay held: nothing else goes to a server that runs other code
      }
      boot = msg.boot;
      helloChecked = true;
    }
    if (msg.type === "session") gotSession = true;
    if (msg.type === "session_closed") closedForGood = true;
    if (msg.type === "reply_result") acknowledge(msg.id);
    if (reloadPending && !outbox.some((e) => isReply(e.msg))) reloadOnce();
    store.dispatch(msg);
    onMessage?.(msg); // the tab binding writes ?session=<key> into the address here
    if (reloadWanted) reloadOnce();
    flush();
  };

  const onClose = () => {
    store.markClosed();
    if (closedForGood) return; // the session is over for this page: the store holds the reason
    if (attempts < MAX_RECONNECT_ATTEMPTS) {
      attempts += 1;
      store.markReconnecting();
      later(connect, backoffMs(attempts));
    } else {
      store.markEnded(); // the server is away (a restart): keep trying until it answers (#312)
      later(connect, MAX_BACKOFF_MS);
    }
  };

  function connect() {
    if (closedForGood) return; // a reconnect scheduled before session_closed does not fire
    const sock = new deps.WebSocket(url());
    ws = sock;
    helloChecked = false;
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
      if (closedForGood) return;
      outbox.push({ msg });
      if (reloadPending && isReply(msg)) sendHeldReplies();
      flush();
    },
    url,
    boot: () => boot,
  };
}
