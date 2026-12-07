// The "harvest a transcript" window's draft, kept outside the window: the old page only hides it, so
// the title, the "building" line, the transcript and the error line survive Cancel and the backdrop
// and are cleared only after a save. `saving` (one request at a time) lives here too, so it also
// survives a close while the request is pending.
import { createStore } from "zustand/vanilla";
import { useStore as useZustandStore } from "zustand";

/** @typedef {Readonly<{ title: string, building: string, text: string, error: string, saving: boolean }>} DraftState */

/**
 * @typedef {object} TranscriptDraft
 * @property {import("zustand/vanilla").StoreApi<DraftState>} api - the Zustand store
 * @property {() => DraftState} get - the current draft
 * @property {(patch: Partial<DraftState>) => void} set - merge; equal values keep the same state
 * @property {() => void} clear - back to empty (all fields)
 */

/** @type {DraftState} */
const EMPTY = Object.freeze({ title: "", building: "", text: "", error: "", saving: false });

/** @returns {TranscriptDraft} */
export function makeTranscriptDraft() {
  const api = createStore(/** @returns {DraftState} */ () => EMPTY);
  return {
    api,
    get: () => api.getState(),
    set: (patch) => {
      // Returning the same object makes Zustand skip the notification (Object.is check).
      api.setState((s) => {
        const keys = /** @type {(keyof DraftState)[]} */ (Object.keys(patch));
        return keys.every((k) => Object.is(s[k], patch[k])) ? s : { ...s, ...patch };
      }, true);
    },
    clear: () => {
      api.setState(EMPTY, true);
    },
  };
}

/** The fields take input only while no save is pending: a pending save clears the draft on success,
 * so anything typed meanwhile would be lost. @param {DraftState} state @returns {boolean} */
export function editable(state) {
  return !state.saving;
}

/** The page's one instance. */
export const transcriptDraft = makeTranscriptDraft();

/**
 * React hook: the current draft (a stored reference).
 * @param {TranscriptDraft} [draft] - defaults to `transcriptDraft`
 * @returns {DraftState}
 */
export function useTranscriptDraft(draft = transcriptDraft) {
  return useZustandStore(draft.api, (s) => s);
}
