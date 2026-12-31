// The project's live external runs (#168): a Kimi or Hermes run returns from its tool at once and
// goes on in the background, so the SDK's sub-agent count never sees it. Each run registers here
// from its start to its end (delivered, failed or cancelled), and /api/status counts them in
// `running`. One register per project server; a start or an end is a status change.
import { nextActivity } from "./registry.js";

/** @typedef {"kimi" | "hermes" | "publish"} ExternalKind */

/** Live runs by a private id. @type {Map<number, ExternalKind>} */
const live = new Map();
let lastId = 0;

/** Register a run that has started. The returned end is idempotent: a second call does nothing.
 * @param {ExternalKind} kind @returns {() => void} */
export function startExternalRun(kind) {
  const id = ++lastId;
  live.set(id, kind);
  nextActivity();
  return () => {
    if (live.delete(id)) nextActivity();
  };
}

/** Register a run for as long as `run` is unsettled: it ends when the promise resolves or rejects.
 * @template T @param {ExternalKind} kind @param {Promise<T>} run @returns {Promise<T>} */
export function trackExternalRun(kind, run) {
  const end = startExternalRun(kind);
  return run.finally(end);
}

/** How many external runs are live now. @returns {number} */
export const externalRunCount = () => live.size;
