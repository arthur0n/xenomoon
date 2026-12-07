// The project page's state: a Zustand vanilla store that starts from the old page's initialState()
// and folds every server message through the old page's reduce(). The reducer keeps the reference of
// every slice it did not change, so a React selector on such a slice does not re-render. Local
// changes (connection, optimistic user turn) use the same transitions as ui/client/.
import { createStore } from "zustand/vanilla";
import { useStore as useZustandStore } from "zustand";
import { initialState } from "../../../client/core/store.js";
import { reduce } from "../../../client/core/reducer.js";

/** @typedef {import("../../../client/core/store.js").State} State */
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
 * @property {(text: string, images?: string[]) => string} addUser - optimistic user turn; returns its cid
 * @property {(key: string, note: string, denied?: boolean) => void} settleApproval - the pending
 *   approval with this `key` gets `settled`; an unknown or settled one leaves the state unchanged
 */

/** A client turn id in the server's `[A-Za-z0-9_-]{1,64}` rule (same choice as chat.js newCid).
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
    addUser: (text, images) => {
      const cid = newCid();
      update((s) => ({
        ...s,
        chat: [...s.chat, { kind: "user", text, ...(images?.length ? { images } : {}), cid }],
        pendingTurns: [...s.pendingTurns, cid],
      }));
      return cid;
    },
    settleApproval: (key, note, denied) => {
      update((s) => {
        const target = s.approvals.find((a) => a.key === key && !a.settled);
        if (!target) return s;
        const settled = { note, ...(denied ? { denied: true } : {}) };
        return {
          ...s,
          approvals: s.approvals.map((a) => (a === target ? { ...a, settled } : a)),
        };
      });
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
