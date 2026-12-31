// Timers of the React running-agents strip as a plain object with
// injected timers: the 1 s ticker that runs only while chips exist, the stale sweep, the chip
// stop with its 4 s fallback, and the turn stop. No DOM and no React; the rules come from
// activity-view.js. dispose() leaves nothing pending, so a StrictMode re-mount is safe.
import {
  sweepStale,
  stopRequest,
  markStopping,
  dropTask,
  STOP_FALLBACK_MS,
} from "./activity-view.js";
import { isPublishTask } from "../../core/reducer.running.js";

/** @typedef {import("../../core/state.js").RunningAgent} RunningAgent */
/** @typedef {import("../../core/state.js").State} State */

/**
 * Timer functions in method form so the platform ones (whose handle types differ) fit.
 * @typedef {object} DriverDeps
 * @property {{ update(fn: (s: Readonly<State>) => State): void }} store
 * @property {(msg: { type: string, taskId?: string }) => void} send
 * @property {{ setInterval(fn: () => void, ms: number): unknown }["setInterval"]} setInterval
 * @property {{ clearInterval(h: unknown): void }["clearInterval"]} clearInterval
 * @property {{ setTimeout(fn: () => void, ms: number): unknown }["setTimeout"]} setTimeout
 * @property {{ clearTimeout(h: unknown): void }["clearTimeout"]} clearTimeout
 * @property {() => number} now
 */

/**
 * @typedef {object} RunningDriver
 * @property {(running: readonly RunningAgent[]) => void} sync - start the ticker for a non-empty list, stop it for an empty one
 * @property {(r: RunningAgent) => void} stopAgent - stop one background worker; ignored when already stopping or without taskId
 * @property {() => void} stopTurn - interrupt the hive turn
 * @property {() => void} dispose - clear every timer; afterwards nothing writes or notifies
 * @property {(listener: (now: number) => void) => () => void} onTick - returns the unsubscribe
 */

/** @param {DriverDeps} deps @returns {RunningDriver} */
export function makeRunningDriver(deps) {
  const { store, send, now } = deps;
  /** @type {unknown} */
  let interval;
  let ticking = false;
  let disposed = false;
  /** @type {Map<string, unknown>} taskId → fallback timer */
  const fallbacks = new Map();
  /** @type {Set<(now: number) => void>} */
  const listeners = new Set();

  /** Apply a running-list rule; the same state object when the rule returns the same list.
   * @param {(running: RunningAgent[]) => RunningAgent[]} rule */
  const setRunning = (rule) => {
    store.update((s) => {
      const next = rule(s.running);
      return next === s.running ? s : { ...s, running: next };
    });
  };

  const tick = () => {
    if (disposed) return;
    const t = now();
    setRunning((running) => sweepStale(running, t));
    for (const l of listeners) l(t);
  };

  const stopTicker = () => {
    if (ticking) deps.clearInterval(interval);
    ticking = false;
    interval = undefined;
  };

  return {
    sync: (running) => {
      if (disposed) return;
      if (!running.length) stopTicker();
      else if (!ticking) {
        interval = deps.setInterval(tick, 1000);
        ticking = true;
      }
    },
    stopAgent: (r) => {
      const req = stopRequest(r);
      if (disposed || !req || fallbacks.has(req.taskId)) return;
      const { taskId } = req;
      send(req.message);
      setRunning((running) => markStopping(running, r.id));
      if (isPublishTask(taskId)) return; // the server's list drops a publish when it has ended (#345)
      const handle = deps.setTimeout(() => {
        fallbacks.delete(taskId);
        if (!disposed) setRunning((running) => dropTask(running, taskId));
      }, STOP_FALLBACK_MS);
      fallbacks.set(taskId, handle);
    },
    stopTurn: () => {
      send({ type: "stop" });
    },
    dispose: () => {
      disposed = true;
      stopTicker();
      for (const h of fallbacks.values()) deps.clearTimeout(h);
      fallbacks.clear();
      listeners.clear();
    },
    onTick: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
