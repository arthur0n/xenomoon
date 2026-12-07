// The "harvest a transcript" window's one request, as the old page sends it (postJSON of
// ui/lib/json.js): POST /api/transcript with a JSON { name, text } body. Resolves to
// { ok: true, data } or { ok: false } (rejected fetch, unparsable body, an answer that is not JSON)
// and never throws; a non-2xx JSON answer (the server's 400 { error }) passes its body through.

/** @typedef {import("./transcript-view.js").Result} Result */
/** @typedef {{ method: string, headers: Record<string, string>, body: string }} PostInit */
/** @typedef {(url: string, init: PostInit) => Promise<{ headers: { get: (name: string) => string | null }, json: () => Promise<unknown> }>} FetchFn */

/** @typedef {{ save: (body: { name: string, text: string }) => Promise<Result> }} TranscriptData */

/** @param {{ fetch?: FetchFn }} [opts] @returns {TranscriptData} */
export function makeTranscriptData({ fetch = (url, init) => globalThis.fetch(url, init) } = {}) {
  return {
    save: async (body) => {
      try {
        const res = await fetch("/api/transcript", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!(res.headers.get("content-type") ?? "").includes("application/json"))
          return { ok: false };
        return { ok: true, data: await res.json() };
      } catch {
        return { ok: false };
      }
    },
  };
}

/** The page's one instance. */
export const transcriptData = makeTranscriptData();
