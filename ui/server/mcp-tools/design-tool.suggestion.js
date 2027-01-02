// The reviewer's suggestion on a finding states its upside and its downside (#350): what the owner
// gains and loses by doing it. This file holds the two inputs of the `findings` op and their check,
// with the same pair rule as an option of a card (ui/lib/card-context.js).
import { z } from "zod";
import { tradeOffProblems } from "../../lib/card-context.js";
import { MAX_TRADE_OFF } from "../../lib/question-preset.js";

/** One input text. @param {string} what */
const text = (what) =>
  z
    .string()
    .optional()
    .describe(
      `Required: what the owner ${what} by doing what the reviewer suggests, one short sentence of at most ${MAX_TRADE_OFF} characters`,
    );

/** The two inputs of a finding; optional here, so the tool's own refusal answers a missing one. */
export const SUGGESTION_FIELDS = { upside: text("gains"), downside: text("loses") };

/** What is wrong with the suggestions of the sent findings, one phrase per finding, by its id.
 * @param {readonly ({ id?: string, upside?: unknown, downside?: unknown } | null)[]} rows
 * @returns {string[]} */
export const suggestionProblems = (rows) =>
  rows.flatMap((f) => {
    const problems = tradeOffProblems(f ?? {});
    return problems.length ? [`the suggestion of ${f?.id ?? ""} has ${problems.join(" and ")}`] : []; // prettier-ignore
  });
