// The Tokens section's loader: one GET /api/usage per load(). Never throws: a non-ok answer, a rejected
// fetch or a non-object body is { ok: false }.
import { pageFetch, request } from "../../core/request.js";

/** @typedef {import("./tokens-view.js").Usage} Usage */
/** @typedef {(url: string) => Promise<{ ok: boolean, json: () => Promise<unknown> }>} FetchFn */
/** @typedef {{ ok: true, data: Usage } | { ok: false }} UsageResult */

/** @param {{ fetch?: FetchFn }} [opts] */
export function makeUsage({ fetch = pageFetch } = {}) {
  return {
    /** @returns {Promise<UsageResult>} */
    async load() {
      const answer = await request(fetch, "/api/usage");
      if (!answer?.ok) return { ok: false };
      const body = await answer.read();
      if (!body.ok || !body.data || typeof body.data !== "object") return { ok: false };
      return { ok: true, data: /** @type {Usage} */ (body.data) };
    },
  };
}

/** The page's one loader. */
export const usage = makeUsage();
