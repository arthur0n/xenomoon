// The Tokens tab's loader: one GET /api/usage per load(), as renderTokens in
// ui/client/features/project/project-tree.js fetches it. Never throws: a non-ok answer, a rejected
// fetch or a non-object body is { ok: false }.

/** @typedef {import("./tokens-view.js").Usage} Usage */
/** @typedef {(url: string) => Promise<{ ok: boolean, json: () => Promise<unknown> }>} FetchFn */
/** @typedef {{ ok: true, data: Usage } | { ok: false }} UsageResult */

/** @param {{ fetch?: FetchFn }} [opts] */
export function makeUsage({ fetch = (url) => globalThis.fetch(url) } = {}) {
  return {
    /** @returns {Promise<UsageResult>} */
    async load() {
      try {
        const res = await fetch("/api/usage");
        if (!res.ok) return { ok: false };
        const body = await res.json();
        if (!body || typeof body !== "object") return { ok: false };
        return { ok: true, data: /** @type {Usage} */ (body) };
      } catch {
        return { ok: false };
      }
    },
  };
}

/** The page's one loader. */
export const usage = makeUsage();
