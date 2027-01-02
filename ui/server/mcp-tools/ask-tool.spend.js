// The `spend` ask (#259): "Which of these commands cost money?", asked once per project while its
// paid-commands list is empty and the owner has not answered. Built here, never by the agent: the
// agent passes only the commands (from the setup's inventory); the card lists them and has two
// buttons, "Save these commands" and "None of them". The card keeps the list and the folder of the
// project that asked; only the owner's click records (tasks-store.setup.js). Typed words are Other
// (#288): his answer, never saved; the card closes and the agent asks again with a new list.
import { z } from "zod";
import { PROJECT_DIR } from "../core/config.js";
import { MAX_LABEL, SPEND_PRESET } from "../../lib/question-preset.js";
import {
  NO_SPEND,
  SAVE_SPEND,
  readSpendAnswer,
  spendCommandsProblem,
} from "../../lib/spend-answer.js";

/** @typedef {{ content: { type: "text", text: string }[], isError: true }} ErrorResult */
/** @typedef {{ text: string, why: string, options: import("../../lib/question-preset.js").WrittenOption[], preset: { preset: "spend", project: string, commands: string[] } }} SpendBuilt */

/** @param {string} text @returns {ErrorResult} */
const fail = (text) => ({ content: [{ type: "text", text }], isError: true });

/** The ask tool's `commands` input (its schema field, ask-tool.js makeAskTool). */
export const SPEND_COMMANDS_FIELD = z
  .array(z.string())
  .optional()
  .describe(
    'Kind "spend" only: the commands the card lists, each a distinctive part of a command ' +
      "line (a script name such as gen-assets, at least 3 characters). The owner's click on " +
      '"Save these commands" saves them; never write the settings file yourself.',
  );

/** The most commands one card lists. */
export const MAX_SPEND_COMMANDS = 20;

const WHY =
  "The framework always asks before a call to a well-known AI service; it cannot know which of this project's own commands spend money. A saved command makes every agent ask you first before running it. Only your click records it.";

/** The `spend` question for the project of this server; refused when a list or an answer is
 * already saved, when a command is under the minimum length or too long, or with an issue, repo,
 * suggest or redo. @param {{ commands?: unknown, issue?: unknown, repo?: unknown, suggest?: unknown, redo?: unknown }} input
 * @param {string} [projectDir] tests @returns {SpendBuilt | ErrorResult} */
export function spendQuestion(input, projectDir = PROJECT_DIR) {
  const extra = ["issue", "repo", "suggest", "redo"].find((k) => input[/** @type {"issue"} */ (k)] !== undefined); // prettier-ignore
  if (extra) return fail(`ask refused: kind "spend" is asked once per project; drop ${extra} (pass commands only).`); // prettier-ignore
  const given = input.commands ?? [];
  const bad = spendCommandsProblem(given);
  if (bad) return fail(`ask refused: ${bad}.`);
  const commands = [...new Set(/** @type {string[]} */ (given).map((c) => c.trim()))];
  if (commands.length > MAX_SPEND_COMMANDS)
    return fail(`ask refused: at most ${MAX_SPEND_COMMANDS} commands on one card; pass the likeliest ones.`); // prettier-ignore
  const long = commands.find((c) => c.length > MAX_LABEL);
  if (long) return fail(`ask refused: the command "${long.slice(0, 40)}…" is longer than ${MAX_LABEL} characters.`); // prettier-ignore
  const now = readSpendAnswer(projectDir);
  if (now.state === "set")
    return fail(`ask refused: the paid commands are already saved (${now.patterns.join(", ")}); it is not asked again. The owner edits the list by hand.`); // prettier-ignore
  if (now.state === "answered")
    return fail(`ask refused: the owner already answered the paid-commands question (${now.at}); it is not asked again.`); // prettier-ignore
  /** @type {import("../../lib/question-preset.js").WrittenOption[]} */
  const options = commands.length
    ? [{ label: SAVE_SPEND, meaning: "Every agent asks you first before it runs one of the listed commands.", upside: "None of them spends money without your yes.", downside: "The work stops and waits for you each time one of them is needed." }] // prettier-ignore
    : [];
  options.push({
    label: NO_SPEND,
    meaning: "No command of this project costs money; the question is not asked again.",
    upside: "The agents run the project's own commands without waiting for you.",
    downside: "If one of them does cost money, it can spend it without asking you.",
  });
  return {
    text: commands.length
      ? "Which of these commands cost money?"
      : "Does any command of this project cost money?",
    why: WHY,
    options,
    preset: { preset: SPEND_PRESET, project: projectDir, commands },
  };
}
