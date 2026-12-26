// A database yes is never asked of the owner (#269): the owner's yes to the Design covers a
// database change, and only CI applies it. One home for the words that find such an ask, read by
// the tasks tool's wait (tasks-store.js flowMove) and the question tools' gate (question-gate.js).

/** Words that name a database change. */
export const DB_WORDS = ["database", "databases", "db", "migration", "migrations", "migrate", "schema", "sql"]; // prettier-ignore

/** Words that ask the owner for a yes. */
export const YES_WORDS = ["approve", "approval", "permission", "consent", "authorize", "go ahead", "your yes", "may i"]; // prettier-ignore

/** A whole-word, any-case match of one of `words` (a space inside a word is any run of spaces).
 * @param {string[]} words @returns {RegExp} */
const wordsRe = (words) =>
  new RegExp(`(?<![\\w-])(?:${words.map((w) => w.replace(/ /g, "\\s+")).join("|")})(?![\\w-])`, "i"); // prettier-ignore

const DB_RE = wordsRe(DB_WORDS);
const YES_RE = wordsRe(YES_WORDS);

/** Does `text` ask the owner for a yes to a database change? One database word and one yes word.
 * @param {unknown} text @returns {boolean} */
export const isDbAsk = (text) => typeof text === "string" && DB_RE.test(text) && YES_RE.test(text);

/** Keys of an ask or form input that hold no text the owner sees. */
const NOT_SHOWN = new Set(["_by", "id", "type", "issue", "repo", "kind"]);

/** Every text of an ask or form the owner sees, joined by new lines (question, why, options and
 * their meanings; a form's title, description, fields and their options).
 * @param {unknown} input @returns {string} */
export function ownerText(input) {
  if (typeof input === "string") return input;
  if (Array.isArray(input)) return input.map(ownerText).filter(Boolean).join("\n");
  if (!input || typeof input !== "object") return "";
  return Object.entries(input)
    .filter(([k]) => !NOT_SHOWN.has(k))
    .map(([, v]) => ownerText(v))
    .filter(Boolean)
    .join("\n");
}

/** What the refusal of a database-yes ask says. */
export const DB_ASK_RULE =
  "a database change is never asked of the owner: the owner's yes to the Design covers it, and only CI applies it, never by hand. " +
  "A missing fact is asked as that fact, without asking a yes; else go on inside the Design.";
