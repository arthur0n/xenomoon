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
 * @property {() => void} markOpen - socket open; a "reconnecting…" status goes back to "running"
 * @property {() => void} markClosed - socket closed; busy and thinking cleared
 * @property {() => void} markReconnecting - status "reconnecting…"
 * @property {() => void} markEnded - retries spent: running cleared, status "ended — refresh…"
 * @property {(text: string, images?: string[], files?: string[]) => string} addUser - a typed turn (`files`: the dropped files' names), pending until its `user_ack`; returns its cid
 * @property {(status: unknown) => void} markLiveSessions - one status stream message: its `sessionList` keys become `liveKeys` (#271); the same keys change nothing
 */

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
        session:
          s.session.status === "reconnecting…" ? { ...s.session, status: "running" } : s.session,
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
        session: { ...s.session, status: "ended — refresh for a new session" },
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
      const now = api.getState().liveKeys;
      if (keys.length === now.length && keys.every((k, i) => k === now[i])) return;
      update((s) => ({ ...s, liveKeys: keys }));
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
