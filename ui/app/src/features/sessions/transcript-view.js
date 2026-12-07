// The "harvest a transcript" window's rules, as the old page's ui/client/features/sessions/transcript.js
// applies them: the draft, the submit check and request body, the harvest prompt, and the outcome of
// the POST /api/transcript answer (an error text, or the prompt and the chat message to send).
// harvestPrompt is a copy: the old one lives unexported inside that DOM module.

/** @typedef {{ title: string, building: string, text: string }} Draft */
/** @typedef {{ ok: true, data: unknown } | { ok: false }} Result */
/** @typedef {{ type: "user_input", text: string, cid: string }} UserInput */
/** @typedef {{ kind: "error", error: string } | { kind: "saved", prompt: string, message: UserInput }} Outcome */

export const EMPTY_TEXT = "Paste the transcript text first.";
export const SAVE_FAILED = "Save failed — restart the UI server (npm start) and try again.";
export const NOT_SAVED = "Could not save the transcript.";

/** @returns {Draft} */
export const emptyDraft = () => ({ title: "", building: "", text: "" });

/**
 * The submit check: an empty text is refused (focus the text box); else the request body.
 * @param {Draft} draft
 * @returns {{ error: string, focus: "text" } | { body: { name: string, text: string } }}
 */
export function submitCheck(draft) {
  const text = draft.text.trim();
  if (!text) return { error: EMPTY_TEXT, focus: "text" };
  return { body: { name: draft.title.trim() || "transcript", text } };
}

/** The prompt the orchestrator acts on. @param {string} path @param {string} building */
export function harvestPrompt(path, building) {
  const b = building.trim();
  const why = b ? `We're about to build ${b}. ` : "";
  return `${why}Harvest the new transcript at ${path} with the researcher in research-transcript mode first, then bring me its recommendations.`;
}

/**
 * What the request result means for the window.
 * @param {Result} result @param {string} building @param {string} cid
 * @returns {Outcome}
 */
export function saveOutcome(result, building, cid) {
  if (!result.ok) return { kind: "error", error: SAVE_FAILED };
  const data = /** @type {{ path?: string, error?: string } | null} */ (result.data);
  if (!data?.path) return { kind: "error", error: data?.error ?? NOT_SAVED };
  const prompt = harvestPrompt(data.path, building);
  return { kind: "saved", prompt, message: { type: "user_input", text: prompt, cid } };
}
