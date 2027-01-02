// The one check of an owner decision card (#230): before any wait, ask, form or Pulse card is
// filed, it must say what it is about, why the owner is asked now, and for each option what it does,
// its upside and its downside (#350). Pure: a card's parts in, nothing (it may be filed) or a
// refusal that names each missing part.

/** One option as the check reads it: a plain label has none of the other parts.
 * @typedef {string | { label: string, meaning?: string, upside?: string, downside?: string }} CardOption */
/** A tick box: its label says what it is, so it needs only the upside and downside of ticking it.
 * @typedef {{ label: string, upside?: string, downside?: string }} CardTick */

import { MAX_MEANING, MAX_TRADE_OFF } from "./question-preset.js";

/** The longest why a card keeps, trimmed: an asked question's why and a wait's kept `waitWhy`. */
export const MAX_WHY = 500;

/** A text that says nothing: "none" or "n/a", any case, with or without a final dot. */
const FILLER = /^(none|n\/a)\.?$/i;

/** What the owner can read of a text: characters that draw nothing are left out, white space is one
 * space; "" when no letter and no digit is left. @param {unknown} v @returns {string} */
function readable(v) {
  if (typeof v !== "string") return "";
  const t = v.replace(/(?!\s)[\p{C}\p{Default_Ignorable_Code_Point}]/gu, "").replace(/\s+/g, " ").trim(); // prettier-ignore
  return /[\p{L}\p{N}]/u.test(t) ? t : "";
}

/** What is wrong with an upside and downside pair (#350), one phrase each, [] when it is good: a
 * part missing, over MAX_TRADE_OFF characters once trimmed (never cut), only a filler, or the same
 * text in both (case, spaces and unseen characters ignored). Used for an option and for a finding's suggestion.
 * @param {{ upside?: unknown, downside?: unknown }} pair @returns {string[]} */
export function tradeOffProblems(pair) {
  const parts = { upside: readable(pair.upside), downside: readable(pair.downside) };
  const problems = Object.entries(parts).flatMap(([part, t]) => {
    if (!t) return [`no "${part}"`];
    const sent = String(pair[/** @type {"upside" | "downside"} */ (part)]).trim().length;
    if (sent > MAX_TRADE_OFF) return [`${sent} characters in "${part}" (at most ${MAX_TRADE_OFF})`];
    return FILLER.test(t) ? [`only "${t}" as "${part}"`] : [];
  });
  const same = parts.upside !== "" && parts.upside.toLowerCase() === parts.downside.toLowerCase();
  return same ? [...problems, `the same text as "upside" and "downside"`] : problems;
}

/** The refusal of a card that lacks one of its parts, or undefined when it has them all: `about`
 * (what it is about, the card's title), `why` (why it is asked now) and for every option a
 * `meaning` (what picking it does) and a good upside and downside (tradeOffProblems); a tick box of
 * `ticks` needs the last two only. A why longer than MAX_WHY, or a meaning longer than MAX_MEANING,
 * once trimmed, is refused with the limit named: no text is ever cut where the owner would read a
 * part of it.
 * @param {{ about?: string, why?: string, options?: readonly CardOption[], ticks?: readonly CardTick[] }} card
 * @returns {string | undefined} */
export function contextRefusal({ about, why, options = [], ticks = [] }) {
  const rows = options.map((o) => (typeof o === "string" ? { label: o } : o));
  const over = tooLong(why, rows);
  /** @type {string[]} */
  const missing = [];
  if (!about?.trim()) missing.push('"about" (what the card is about)');
  if (!why?.trim()) missing.push('"why" (why the owner is asked now)');
  const bare = rows.filter((o) => !o.meaning?.trim()).map((o) => `"${o.label}"`);
  if (bare.length) missing.push(`a "meaning" (what picking it does) for ${bare.join(", ")}`);
  const weak = [...rows, ...ticks].flatMap((o) => {
    const problems = tradeOffProblems(o);
    return problems.length ? [`"${o.label}" has ${problems.join(" and ")}`] : [];
  });
  const parts = [...over, ...(missing.length ? [`it has no ${missing.join(", no ")}`] : []), ...weak]; // prettier-ignore
  if (!parts.length) return undefined;
  return `card refused: ${parts.join("; ")}. ${over.length ? "Say it shorter. " : ""}Every card for the owner says what it is about, why it is asked now and, for each option, what it does, its upside (what the owner gains) and its downside (what he loses), at most ${MAX_TRADE_OFF} characters each; nothing was filed.`;
}

/** A why or a meaning over its limit once trimmed, one phrase each.
 * @param {string | undefined} why @param {readonly Exclude<CardOption, string>[]} options
 * @returns {string[]} */
function tooLong(why, options) {
  /** @type {string[]} */
  const over = [];
  const w = why?.trim().length ?? 0;
  if (w > MAX_WHY) over.push(`its "why" has ${w} characters (at most ${MAX_WHY})`);
  for (const o of options) {
    const m = o.meaning?.trim().length ?? 0;
    if (m > MAX_MEANING)
      over.push(`the "meaning" of "${o.label}" has ${m} characters (at most ${MAX_MEANING})`);
  }
  return over;
}
