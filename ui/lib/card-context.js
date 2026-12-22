// The one check of an owner decision card (#230): before any wait, ask, form or Pulse card is
// filed, it must say what it is about, why the owner is asked now, and what each option does.
// Pure: a card's three parts in, nothing (it may be filed) or a refusal that names the missing part.

/** One option as the check reads it: a plain label has no meaning.
 * @typedef {string | { label: string, meaning?: string }} CardOption */

import { MAX_MEANING } from "./question-preset.js";

/** The longest why a card keeps, trimmed: an asked question's why and a wait's kept `waitWhy`. */
export const MAX_WHY = 500;

/** The refusal of a card that lacks one of its three parts, or undefined when it has all three:
 * `about` (what it is about, the card's title), `why` (why it is asked now) and a `meaning` for
 * every option (what picking it does). A card with no options needs no meaning. A why longer than
 * MAX_WHY, or a meaning longer than MAX_MEANING, once trimmed, is refused with the limit named:
 * neither is ever cut where the owner would read a part of it.
 * @param {{ about?: string, why?: string, options?: readonly CardOption[] }} card
 * @returns {string | undefined} */
export function contextRefusal({ about, why, options = [] }) {
  const long = tooLong(why, options);
  if (long) return long;
  /** @type {string[]} */
  const missing = [];
  if (!about?.trim()) missing.push('"about" (what the card is about)');
  if (!why?.trim()) missing.push('"why" (why the owner is asked now)');
  const bare = options
    .filter((o) => typeof o === "string" || !o.meaning?.trim())
    .map((o) => (typeof o === "string" ? o : o.label));
  if (bare.length)
    missing.push(`a "meaning" (what picking it does) for ${bare.map((l) => `"${l}"`).join(", ")}`);
  if (!missing.length) return undefined;
  return `card refused: it has no ${missing.join(", no ")}. Every card for the owner says what it is about, why it is asked now and what each option does; nothing was filed.`;
}

/** The refusal of a why or a meaning over its limit once trimmed, or undefined.
 * @param {string | undefined} why @param {readonly CardOption[]} options
 * @returns {string | undefined} */
function tooLong(why, options) {
  /** @type {string[]} */
  const over = [];
  const w = why?.trim().length ?? 0;
  if (w > MAX_WHY) over.push(`its "why" has ${w} characters (at most ${MAX_WHY})`);
  for (const o of options) {
    if (typeof o === "string") continue;
    const m = o.meaning?.trim().length ?? 0;
    if (m > MAX_MEANING)
      over.push(`the "meaning" of "${o.label}" has ${m} characters (at most ${MAX_MEANING})`);
  }
  if (!over.length) return undefined;
  return `card refused: ${over.join(", ")}. Say it shorter; nothing was filed.`;
}
