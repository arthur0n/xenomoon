// The "harvest a transcript" window's one request (postJSON of core/request.js): POST
// /api/transcript with a JSON { name, text } body. Resolves to
// { ok: true, data } or { ok: false } (rejected fetch, unparsable body, an answer that is not JSON)
// and never throws; a non-2xx JSON answer (the server's 400 { error }) passes its body through.
import { pageFetch, postJSON } from "../../core/request.js";

/** @typedef {import("./transcript-view.js").Result} Result */
/** @typedef {{ method: string, headers: Record<string, string>, body: string }} PostInit */
/** @typedef {(url: string, init: PostInit) => Promise<{ headers: { get: (name: string) => string | null }, json: () => Promise<unknown> }>} FetchFn */

/** @typedef {{ save: (body: { name: string, text: string }) => Promise<Result> }} TranscriptData */

/** @param {{ fetch?: FetchFn }} [opts] @returns {TranscriptData} */
export function makeTranscriptData({ fetch = pageFetch } = {}) {
  return {
    save: async (body) => /** @type {Result} */ (await postJSON(fetch, "/api/transcript", body)),
  };
}

/** The page's one instance. */
export const transcriptData = makeTranscriptData();
