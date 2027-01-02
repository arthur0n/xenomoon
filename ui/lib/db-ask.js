// A schema-change yes is never asked of the owner (#269, #333): his yes to the Design covers it. One
// home for the words that find such an ask, read by the tasks tool's wait (tasks-store.wait.js) and
// the question tools' gate (question-gate.js). Only a question is read, each with its own choices:
// never a note, a title or the background (#333).

/** Words that name a schema change (#333: a bare "database" or "sql" is no change). */
export const SCHEMA_WORDS = ["migration", "migrations", "migrate", "schema", "schemas", "alter table", "create table", "drop table"]; // prettier-ignore

/** Words that ask the owner for a yes. */
export const YES_WORDS = ["approve", "approval", "permission", "consent", "authorize", "go ahead", "your yes", "may i"]; // prettier-ignore

/** A whole-word, any-case match of one of `words` (a space inside a word is any run of spaces).
 * @param {string[]} words @returns {RegExp} */
const wordsRe = (words) =>
  new RegExp(`(?<![\\w-])(?:${words.map((w) => w.replace(/ /g, "\\s+")).join("|")})(?![\\w-])`, "i"); // prettier-ignore

const SCHEMA_RE = wordsRe(SCHEMA_WORDS);
const YES_RE = wordsRe(YES_WORDS);

/** Does `text` ask the owner for a yes to a schema change? One schema word and one yes word.
 * @param {unknown} text @returns {boolean} */
export const isDbAsk = (text) =>
  typeof text === "string" && SCHEMA_RE.test(text) && YES_RE.test(text);

/** Does one of `texts` (questionTexts) ask the owner for a schema-change yes?
 * @param {unknown} texts @returns {boolean} */
export const isDbAskIn = (texts) => Array.isArray(texts) && texts.some(isDbAsk);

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

/** A text or "". @param {unknown} v @returns {string} */
const str = (v) => (typeof v === "string" ? v : "");

/** The texts of a list of choices: a plain string, or a label with its meaning or
 * description, its upside and its downside (#350).
 * @param {unknown} options @returns {string[]} */
function choiceTexts(options) {
  if (!Array.isArray(options)) return [];
  /** @type {unknown[]} */ const list = options;
  return list.map((o) => {
    if (typeof o === "string") return o;
    const c = /** @type {{ label?: unknown, meaning?: unknown, description?: unknown, upside?: unknown, downside?: unknown } | null} */ (o); // prettier-ignore
    return [c?.label, c?.meaning, c?.description, c?.upside, c?.downside].map(str).filter(Boolean).join("\n"); // prettier-ignore
  });
}

/** The questions of an ask or a form, one text each with its own choices (#333): an ask's question
 * with its options; each form field that is not a note, its label (a tick box: with its upside and downside) with its
 * options. Never read: a
 * form's title, description and notes; an ask's why, recommendation and defaultAction.
 * @param {unknown} input @returns {string[]} */
export function questionTexts(input) {
  const i = /** @type {{ fields?: unknown, question?: unknown, options?: unknown } | null} */ (
    input && typeof input === "object" ? input : null
  );
  if (!i) return [];
  /** @param {unknown[]} parts */
  const join = (parts) => parts.map(str).filter(Boolean).join("\n");
  if (Array.isArray(i.fields)) {
    /** @type {({ type?: unknown, label?: unknown, upside?: unknown, downside?: unknown, options?: unknown } | null)[]} */
    const fields = i.fields;
    return fields
      .filter((f) => f && typeof f === "object" && f.type !== "note")
      .map((f) => join([f?.label, f?.upside, f?.downside, ...choiceTexts(f?.options)]));
  }
  return [join([i.question, ...choiceTexts(i.options)])];
}

/** What the refusal of a schema-change yes says (#333): it names the record card, never who
 * applies the change. */
export const DB_ASK_RULE =
  "a schema change is never asked of the owner: his yes to the Design covers it. " +
  'A change of records is asked on its own record card: the tasks tool, op "flow" to "waiting-owner" with `records`. ' +
  "A missing fact is asked as that fact, without asking a yes; else go on inside the Design.";
