// The project page's state: a Zustand vanilla store that starts from initialState() (state.js)
// and folds every server message through reduce() (reducer.js). The reducer keeps the reference of
// every slice it did not change, so a React selector on such a slice does not re-render. Local
// changes (connection, optimistic user turn) are the transitions below.
import { createStore } from "zustand/vanilla";
import { useStore as useZustandStore } from "zustand";
import { initialState } from "./state.js";
import { reduce } from "./reducer.js";

/** @typedef {import("./state.js").State} State */
/** @typedef {import("../../../lib/types.js").ServerMsg} ServerMsg */

/**
 * @typedef {object} AppStore
 * @property {import("zustand/vanilla").StoreApi<State>} api - the Zustand store (for `useStore`)
 * @property {() => Readonly<State>} getState
 * @property {(msg: ServerMsg) => void} dispatch - fold one server message through `reduce`
 * @property {(fn: (s: Readonly<State>) => State) => void} update - a local, non-protocol change
 * @property {() => void} markOpen - socket open; a waiting status ("reconnecting…", "server away…") goes back to "running"
 * @property {() => void} markClosed - socket closed; busy and thinking cleared
 * @property {() => void} markReconnecting - status "reconnecting…"
 * @property {() => void} markEnded - quick retries spent: running cleared, status "server away — trying again" (#312)
 * @property {(text: string, images?: string[], files?: string[]) => string} addUser - a typed turn (`files`: the dropped files' names), pending until its `user_ack`; returns its cid
 * @property {(status: unknown) => void} markLiveSessions - one status stream message: its `sessionList` keys become `liveKeys` (#271) and its rows `liveRows` (#327); the same ones change nothing
 */

/** The status while the page keeps trying a server that is away (a restart, #312). */
const SERVER_AWAY = "server away — trying again";
/** The waiting statuses an open socket clears. */
const WAITING = new Set(["reconnecting…", SERVER_AWAY]);

/** The session keys of one status stream message (`/api/status/stream`, its `sessionList`), in
 * its order; an entry without a string key is skipped, a message without a list gives none.
 * @param {unknown} status @returns {string[]} */
export function liveSessionKeys(status) {
  const list = /** @type {{ sessionList?: unknown } | null} */ (status)?.sessionList;
  if (!Array.isArray(list)) return [];
  return /** @type {unknown[]} */ (list)
    .map((e) => /** @type {{ key?: unknown } | null} */ (e)?.key)
    .filter((k) => typeof k === "string");
}

/** The live sessions of one status stream message as the Tasks list reads them (#327): key, SDK id,
 * and the text of the card it waits on (`card: true` entries only). An entry without a string key
 * is skipped. @param {unknown} status @returns {import("./state.js").LiveRow[]} */
export function liveSessionRows(status) {
  const list = /** @type {{ sessionList?: unknown } | null} */ (status)?.sessionList;
  if (!Array.isArray(list)) return [];
  return /** @type {Array<{ key?: unknown, id?: unknown, waiting?: unknown, card?: unknown } | null>} */ (
    list
  ).flatMap((e) => {
    // prettier-ignore
    if (typeof e?.key !== "string") return [];
    const id = typeof e.id === "string" ? e.id : null;
    const waiting = e.card === true && typeof e.waiting === "string" ? { waiting: e.waiting } : {};
    return [{ key: e.key, id, ...waiting }];
  });
}

/** A client turn id in the server's `[A-Za-z0-9_-]{1,64}` rule (a random UUID).
 * @returns {string} */
function defaultCid() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * @param {{ newCid?: () => string }} [opts]
 * @returns {AppStore}
 */
export function makeStore({ newCid = defaultCid } = {}) {
  const api = createStore(/** @returns {State} */ () => initialState());
  /** @param {(s: Readonly<State>) => State} fn */
  const update = (fn) => {
    api.setState((s) => fn(s), true);
  };
  return {
    api,
    getState: api.getState,
    dispatch: (msg) => {
      update((s) => reduce(s, msg));
    },
    update,
    markOpen: () => {
      update((s) => ({
        ...s,
        connection: { open: true },
        session: WAITING.has(s.session.status) ? { ...s.session, status: "running" } : s.session,
      }));
    },
    markClosed: () => {
      update((s) => ({
        ...s,
        connection: { open: false },
        busy: false,
        thinking: { active: false, label: "" },
      }));
    },
    markReconnecting: () => {
      update((s) => ({ ...s, session: { ...s.session, status: "reconnecting…" } }));
    },
    markEnded: () => {
      update((s) => ({
        ...s,
        running: [],
        session: { ...s.session, status: SERVER_AWAY },
      }));
    },
    addUser: (text, images, files) => {
      const cid = newCid();
      // Pending at the bottom of the chat until the server's `user_ack` brings its entry (#176).
      const turn = {
        cid,
        text,
        ...(images?.length ? { images } : {}),
        ...(files?.length ? { files } : {}),
      };
      update((s) => ({ ...s, pendingTurns: [...s.pendingTurns, turn] }));
      return cid;
    },
    markLiveSessions: (status) => {
      const keys = liveSessionKeys(status);
      const rows = liveSessionRows(status);
      const { liveKeys: now, liveRows: was } = api.getState();
      const sameKeys = keys.length === now.length && keys.every((k, i) => k === now[i]);
      const sameRows = JSON.stringify(rows) === JSON.stringify(was);
      if (sameKeys && sameRows) return;
      update((s) => ({ ...s, liveKeys: sameKeys ? now : keys, liveRows: sameRows ? was : rows }));
    },
  };
}

/** The page's one store. Creating it has no side effect (no socket, no DOM). */
export const appStore = makeStore();

/**
 * React hook: the selected part of the page state; re-renders only when it changes (Object.is).
 * @template T
 * @param {(s: State) => T} selector
 * @param {AppStore} [store] - defaults to `appStore`
 * @returns {T}
 */
export function useStore(selector, store = appStore) {
  return useZustandStore(store.api, selector);
}
