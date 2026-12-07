// The done-task fade of the tasks board, the retire machinery of ui/client/features/tasks/tasks.js
// (armRetire/cancelRetire/render) as a hook. retireStep (tasks-view.js) says which ids revive and
// which arm; the timers live in a ref (one per id, never stacked), state holds only what the render
// needs: the dismissed ids and the fading ids. Every timer is cleared on unmount.
import { useEffect, useRef, useState } from "react";
import { FADE_AFTER_MS, FADE_MS, retireStep } from "./tasks-view.js";

/** @typedef {import("../../../../lib/types.js").Task} Task */

/** A copy of `set` with `id` added or removed, or `set` itself when nothing changes (React then skips
 * the render). @param {ReadonlySet<string>} set @param {string} id @param {boolean} on
 * @returns {ReadonlySet<string>} */
function toggled(set, id, on) {
  if (set.has(id) === on) return set;
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}

/** @param {ReadonlySet<string>} set @param {readonly string[]} ids @returns {ReadonlySet<string>} */
function without(set, ids) {
  if (!ids.some((id) => set.has(id))) return set;
  const next = new Set(set);
  for (const id of ids) next.delete(id);
  return next;
}

/** @param {readonly Task[]} tasks
 * @returns {{ dismissed: ReadonlySet<string>, fading: ReadonlySet<string> }} */
export function useRetire(tasks) {
  const [dismissed, setDismissed] = useState(() => /** @type {ReadonlySet<string>} */ (new Set()));
  const [fading, setFading] = useState(() => /** @type {ReadonlySet<string>} */ (new Set()));
  /** id -> its running timer (first the wait, then the fade). @type {import("react").RefObject<Map<string, ReturnType<typeof setTimeout>>>} */
  const timers = useRef(new Map());

  // Unmount (and StrictMode's simulated unmount): clear every timer and forget them, so the
  // effect below arms afresh on the remount instead of believing a cleared timer still runs.
  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const t of map.values()) clearTimeout(t);
      map.clear();
    };
  }, []);

  useEffect(() => {
    const map = timers.current;
    const { revive, arm } = retireStep(tasks, dismissed);
    for (const id of revive) {
      const t = map.get(id);
      if (t !== undefined) {
        clearTimeout(t);
        map.delete(id);
      }
    }
    if (revive.length) {
      setDismissed((s) => without(s, revive));
      setFading((s) => without(s, revive));
    }
    for (const id of arm) {
      if (map.has(id)) continue;
      map.set(
        id,
        setTimeout(() => {
          setFading((s) => toggled(s, id, true));
          map.set(
            id,
            setTimeout(() => {
              map.delete(id);
              setDismissed((s) => toggled(s, id, true));
              setFading((s) => toggled(s, id, false));
            }, FADE_MS),
          );
        }, FADE_AFTER_MS),
      );
    }
  }, [tasks, dismissed]);

  return { dismissed, fading };
}
