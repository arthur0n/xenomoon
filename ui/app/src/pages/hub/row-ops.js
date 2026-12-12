// The running request (start, stop, open, or a session's open, new or stop) and the last refusal of each row, keyed by row id and
// kept outside the row component: a row that moves to the other group (and is remounted) stays busy and keeps its message,
// a second request for a row never starts while one runs, and the result for a row that has left the
// list is dropped. An accepted start or stop keeps the row busy until the feed shows the row in
// another state than the one it had when the request was sent, or SETTLE_MS after the answer: the
// server answers before its watcher refreshes the feed, so without this the row shows its old
// buttons for a moment. While the page is reconnecting the start and stop buttons are blocked
// (blockedOf). No React; App.jsx reads it through useSyncExternalStore.

import { defaultTimers } from "./hub-api.js";

/** @typedef {"start" | "stop" | "open" | "session-open" | "session-new" | "session-stop"} Busy */
/** @typedef {{ reason: string }} Problem */
/** @typedef {{ busy: Busy | null, problem: Problem | null }} RowOp */
/** @typedef {{ ok: true } | { ok: false, reason: string }} OpResult */
/** @typedef {import("./hub-api.js").Timers} Timers */
/** @typedef {{ timers?: Timers, settleMs?: number }} RowOpsDeps */

/** The longest an accepted start or stop waits for the feed to show the row's new state. */
export const SETTLE_MS = 6000;

/** @type {RowOp} */
export const IDLE = Object.freeze({ busy: null, problem: null });

/** The kinds that, once accepted, keep the row busy until the feed shows its new state (or SETTLE_MS).
 * @type {ReadonlySet<Busy>} */
const WAITS_FOR_FEED = new Set(/** @type {Busy[]} */ (["start", "stop"]));
/** The kinds that talk to the hub, so they are blocked while the page is reconnecting. The open
 * kinds are not: they only open a tab on the project's own address (open-project.js).
 * @type {ReadonlySet<Busy>} */
const NEEDS_HUB = new Set(/** @type {Busy[]} */ (["start", "stop", "session-stop"]));
/** The kinds whose success clears the row's problem; the others leave it as it was.
 * @type {ReadonlySet<Busy>} */
const CLEARS_PROBLEM = NEEDS_HUB;

/** Whether a row's `kind` button is blocked: while any request of the row runs, and for a kind that
 * talks to the hub while the page is reconnecting.
 * @param {Busy | null} busy @param {Busy} kind @param {boolean} stale */
export function blockedOf(busy, kind, stale) {
  return busy !== null || (stale && NEEDS_HUB.has(kind));
}

/** @param {RowOpsDeps} [deps] */
export function makeRowOps(deps = {}) {
  const timers = deps.timers ?? defaultTimers;
  const settleMs = deps.settleMs ?? SETTLE_MS;
  /** Replaced, never mutated, on every change, so it is a valid store snapshot.
   * @type {ReadonlyMap<string, RowOp>} */
  let ops = new Map();
  /** The ids of the rows on the page, or null before the first list. @type {Set<string> | null} */
  let present = null;
  /** The last state the feed showed for each row. @type {Map<string, string>} */
  const states = new Map();
  /** Each accepted-or-running start/stop waiting for its row's new state: the state when it was
   * sent, whether the feed already showed another, and the settle timer once answered.
   * @type {Map<string, { from: string | undefined, moved: boolean, timer: unknown }>} */
  const waits = new Map();
  /** @type {Set<() => void>} */
  const listeners = new Set();

  /** @param {(next: Map<string, RowOp>) => void} change */
  const update = (change) => {
    const next = new Map(ops);
    change(next);
    ops = next;
    for (const l of [...listeners]) l();
  };

  /** @param {() => void} listener @returns {() => void} */
  const subscribe = (listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  /** Ends a start/stop wait: its timer is cleared. @param {string} id */
  const endWait = (id) => {
    const w = waits.get(id);
    if (w?.timer !== null && w?.timer !== undefined) timers.clear(w.timer);
    waits.delete(id);
  };

  /** The rows now on the page, with their states: the refusals of the others are forgotten (a
   * running request is kept until it ends, so a row that comes back meanwhile is still busy); an
   * answered start/stop whose row left, or now shows another state, ends.
   * @param {Iterable<string>} ids @param {ReadonlyMap<string, string>} [now] each row's state */
  const keep = (ids, now) => {
    present = new Set(ids);
    for (const [id, state] of now ?? []) states.set(id, state);
    for (const id of [...states.keys()]) if (!present.has(id)) states.delete(id);
    /** @type {string[]} */
    const settled = [];
    for (const [id, w] of waits) {
      const gone = !present.has(id);
      if (!gone && (!now || !now.has(id) || now.get(id) === w.from)) continue;
      if (w.timer !== null) settled.push(id);
      else if (!gone) w.moved = true;
    }
    for (const id of settled) endWait(id);
    const drop = [...ops].filter(
      ([id, op]) => !present?.has(id) && (op.busy === null || settled.includes(id)),
    );
    const idle = settled.filter((id) => present?.has(id));
    if (drop.length || idle.length)
      update((m) => {
        for (const [id] of drop) m.delete(id);
        for (const id of idle) m.set(id, { busy: null, problem: m.get(id)?.problem ?? null });
      });
  };

  /** Starts `call` at once unless this row has one running. A refusal sets its reason as the row's
   * problem; a successful start, stop or session stop clears it, a successful open leaves it as it was.
   * @param {string} id @param {Busy} kind @param {() => Promise<OpResult>} call
   * @returns {boolean} false when a request for this row already runs */
  const run = (id, kind, call) => {
    const was = ops.get(id) ?? IDLE;
    if (was.busy !== null) return false;
    update((m) => m.set(id, { busy: kind, problem: was.problem }));
    if (WAITS_FOR_FEED.has(kind))
      waits.set(id, { from: states.get(id), moved: false, timer: null });
    /** @param {OpResult} res */
    const done = (res) => {
      const wait = waits.get(id);
      if (present && !present.has(id)) {
        endWait(id);
        update((m) => m.delete(id));
        return;
      }
      if (res.ok && wait && !wait.moved) {
        // Accepted: busy until the feed shows another state (keep) or settleMs pass.
        wait.timer = timers.set(() => {
          waits.delete(id);
          update((m) => m.set(id, { busy: null, problem: m.get(id)?.problem ?? null }));
        }, settleMs);
        update((m) => m.set(id, { busy: kind, problem: null }));
        return;
      }
      endWait(id);
      const problem = !res.ok
        ? { reason: res.reason }
        : CLEARS_PROBLEM.has(kind)
          ? null
          : was.problem;
      update((m) => m.set(id, { busy: null, problem }));
    };
    /** `call` runs here, synchronously (a new tab needs the click's user activation); a throw
     * from it ends the request as a rejection does. @type {Promise<OpResult>} */
    let pending;
    try {
      pending = call();
    } catch (err) {
      pending = Promise.reject(err);
    }
    pending.then(done, (/** @type {unknown} */ err) => {
      done({ ok: false, reason: err instanceof Error ? err.message : String(err) });
    });
    return true;
  };

  return {
    subscribe,
    keep,
    run,
    /** Clears every settle timer (the page unmounts). */
    dispose: () => {
      for (const id of [...waits.keys()]) endWait(id);
    },
    /** @returns {ReadonlyMap<string, RowOp>} */
    snapshot: () => ops,
  };
}

/** @typedef {ReturnType<typeof makeRowOps>} RowOps */
