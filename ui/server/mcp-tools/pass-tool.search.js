// The owner pass's own input checks and its look for an older framework issue (#239). Split out of
// pass-tool.js. The pass needs no issue: the agent sends 2 to 4 search words and the report it would
// file, in the same one call. The search is one GitHub title search for an open issue (#281: an open
// issue found gets a line, not a new issue) in the framework's repo, through
// the same gh runner and repo reader the pass used before (runGh, frameworkRepo); a search that
// fails finds nothing and never stops the card.

/** The fewest and most search words. */
export const SEARCH_WORDS_MIN = 2;
export const SEARCH_WORDS_MAX = 4;

/** @typedef {{ title: string, whatHappened: string, expected: string }} PassReport */
/** @typedef {{ number: number, title: string, state: "open" }} OlderIssue */
/** @typedef {(args: string[]) => { status: number | null, stdout: string, error?: Error }} PassGh */

/** The words of `text`, split on white space. @param {string} text @returns {string[]} */
export const searchWordsOf = (text) => text.trim().split(/\s+/).filter(Boolean);

/** A plain search word (#281): letters and digits, with - _ or . only inside it, so no word is
 * read by gh as an option (`-R`) or by GitHub as a qualifier (`repo:x`). */
const PLAIN_WORD = /^[\p{L}\p{N}]+(?:[-_.][\p{L}\p{N}]+)*$/u;

/** The refusal for search words that are not 2 to 4 plain words, else null. @param {unknown} text
 * @returns {string | null} */
export function searchWordsRefusal(text) {
  const words = typeof text === "string" ? searchWordsOf(text) : [];
  const n = words.length;
  if (n < SEARCH_WORDS_MIN || n > SEARCH_WORDS_MAX)
    return `searchWords must be ${SEARCH_WORDS_MIN} to ${SEARCH_WORDS_MAX} words that name the gap (it has ${n}). Call the pass again with them. Nothing was run.`; // prettier-ignore
  if (words.every((w) => PLAIN_WORD.test(w))) return null;
  return "searchWords must be plain words: letters and digits, with - _ or . only inside a word (no option such as -R, no qualifier such as repo:). Call the pass again with them. Nothing was run."; // prettier-ignore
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

/** Whether `hit` is an open issue (not a pull request) of `repo` (#281: only such a hit counts).
 * @param {Record<string, unknown>} hit @param {string} repo */
function isOpenIssueOf(hit, repo) {
  const where = /** @type {Record<string, unknown>} */ (hit.repository ?? {});
  const name = typeof where.nameWithOwner === "string" ? where.nameWithOwner.toLowerCase() : "";
  const state = typeof hit.state === "string" ? hit.state.toLowerCase() : "";
  return state === "open" && hit.isPullRequest === false && name === repo.toLowerCase();
}

/** The best title match for `words` among the framework repo's OPEN issues, or null when there is
 * none, the hit is not an open issue of that repo, the repo cannot be read or gh fails.
 * @param {string} words @param {string | null} repo @param {PassGh} gh
 * @returns {OlderIssue | null} */
export function olderIssue(words, repo, gh) {
  if (!repo) return null;
  const args = ["search", "issues", ...searchWordsOf(words), "-R", repo, "--match", "title", "--state", "open"]; // prettier-ignore
  const r = gh([...args, "--json", "number,title,state,isPullRequest,repository", "--limit", "1"]);
  if (r.status !== 0 || r.error) return null;
  try {
    const list = /** @type {unknown} */ (JSON.parse(r.stdout));
    const first = /** @type {unknown} */ (Array.isArray(list) ? list[0] : undefined);
    const hit = /** @type {Record<string, unknown>} */ (first ?? {});
    if (typeof hit.number !== "number" || typeof hit.title !== "string") return null;
    return isOpenIssueOf(hit, repo) ? { number: hit.number, title: hit.title, state: "open" } : null; // prettier-ignore
  } catch {
    return null;
  }
}
