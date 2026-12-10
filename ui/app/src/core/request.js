// The page's one request code: every data file sends through request()/post() with its injected
// fetch. Never throws: a fetch that throws or rejects is `null`; otherwise an Answer with the
// status and the content type, whose body is read only when the caller asks (read()). What a
// status, a content type or a 404 means stays with the caller. The hub's row request
// (pages/hub/hub-api.js) keeps its own timeout code; eslint refuses any other `fetch(` call.

/** @typedef {{ method: string, headers?: Record<string, string>, body?: string }} Init */
/**
 * What the code here reads of a reply; a real Response has all of it.
 * @typedef {object} Reply
 * @property {boolean} [ok]
 * @property {number} [status]
 * @property {{ get(name: string): string | null }} [headers]
 * @property {() => Promise<unknown>} json
 */
/** Method form, so a fake whose init is narrower (or absent) fits.
 * @typedef {{ call(url: string, init?: Init): Promise<Reply> }["call"]} FetchFn */
/** @typedef {{ ok: true, data: unknown } | { ok: false }} Read */
/**
 * @typedef {object} Answer
 * @property {boolean} ok - the HTTP status is 2xx
 * @property {number} status - the HTTP status (0 when the reply carries none)
 * @property {boolean} isJSON - the content type says application/json
 * @property {() => Promise<Read>} read - the body parsed as JSON, or { ok: false }; never rejects
 */

/** The browser's fetch, read at call time (a test may never touch it). @param {string} url @param {Init} [init] */
export const pageFetch = (url, init) => globalThis.fetch(url, init);

/**
 * Send one request: GET without `init`.
 * @param {FetchFn} fetch @param {string} url @param {Init} [init]
 * @returns {Promise<Answer | null>} null when the request did not get an answer
 */
export async function request(fetch, url, init) {
  /** @type {Reply} */
  let res;
  try {
    res = await (init ? fetch(url, init) : fetch(url));
  } catch {
    return null;
  }
  return {
    ok: res.ok === true,
    status: res.status ?? 0,
    isJSON: (res.headers?.get("content-type") ?? "").includes("application/json"),
    read: async () => {
      try {
        return { ok: true, data: await res.json() };
      } catch {
        return { ok: false };
      }
    },
  };
}

/**
 * POST `body` as JSON and pass any JSON answer through whatever its status; no answer, an answer
 * that is not JSON by its content type (its body is not read) or an unparsable body is { ok: false }.
 * @param {FetchFn} fetch @param {string} url @param {unknown} body
 * @returns {Promise<Read>}
 */
export async function postJSON(fetch, url, body) {
  const answer = await request(fetch, url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return answer?.isJSON ? answer.read() : { ok: false };
}
