// The owner pass's own input checks and its look for an older framework issue (#239). Split out of
// pass-tool.js. The pass needs no issue: the agent sends 2 to 4 search words and the report it would
// file, in the same one call. The search is one GitHub title search in the framework's repo, through
// the same gh runner and repo reader the pass used before (runGh, frameworkRepo); a search that
// fails finds nothing and never stops the card.

/** The fewest and most search words. */
export const SEARCH_WORDS_MIN = 2;
export const SEARCH_WORDS_MAX = 4;

/** @typedef {{ title: string, whatHappened: string, expected: string }} PassReport */
/** @typedef {{ number: number, title: string, state: "open" | "closed" }} OlderIssue */
/** @typedef {(args: string[]) => { status: number | null, stdout: string, error?: Error }} PassGh */

/** The words of `text`, split on white space. @param {string} text @returns {string[]} */
export const searchWordsOf = (text) => text.trim().split(/\s+/).filter(Boolean);

/** The refusal for search words that are not 2 to 4 words, else null. @param {unknown} text
 * @returns {string | null} */
export function searchWordsRefusal(text) {
  const n = typeof text === "string" ? searchWordsOf(text).length : 0;
  if (n >= SEARCH_WORDS_MIN && n <= SEARCH_WORDS_MAX) return null;
  return `searchWords must be ${SEARCH_WORDS_MIN} to ${SEARCH_WORDS_MAX} words that name the gap (it has ${n}). Call the pass again with them. Nothing was run.`; // prettier-ignore
}

/** The refusal for a report with an empty part, else null. @param {unknown} report
 * @returns {string | null} */
export function reportRefusal(report) {
  const r = /** @type {Record<string, unknown>} */ (report ?? {});
  const empty = ["title", "whatHappened", "expected"].filter(
    (k) => typeof r[k] !== "string" || !r[k].trim(),
  );
  if (!empty.length) return null;
  return `The report needs a title, whatHappened and expected; empty: ${empty.join(", ")}. Call the pass again with them. Nothing was run.`; // prettier-ignore
}

/** The best title match for `words` among the framework repo's issues, open or closed, or null when
 * there is none, the repo cannot be read or gh fails.
 * @param {string} words @param {string | null} repo @param {PassGh} gh
 * @returns {OlderIssue | null} */
export function olderIssue(words, repo, gh) {
  if (!repo) return null;
  const args = ["search", "issues", ...searchWordsOf(words), "-R", repo, "--match", "title"];
  const r = gh([...args, "--json", "number,title,state", "--limit", "1"]);
  if (r.status !== 0 || r.error) return null;
  try {
    const list = /** @type {unknown} */ (JSON.parse(r.stdout));
    const first = /** @type {unknown} */ (Array.isArray(list) ? list[0] : undefined);
    const hit = /** @type {Record<string, unknown>} */ (first ?? {});
    const state = typeof hit.state === "string" ? hit.state.toLowerCase() : "";
    if (typeof hit.number !== "number" || typeof hit.title !== "string") return null;
    if (state !== "open" && state !== "closed") return null;
    return { number: hit.number, title: hit.title, state };
  } catch {
    return null;
  }
}
