// The owner's answer to "which commands of this project cost money?" (#259): the list is
// `policy.spendPatterns` in the project's `.xenomoon/settings.json`, and
// `policy.spendPatternsAnswered` (the date of the answer) marks that the owner answered. The
// question is asked only while the list is empty and the mark is missing. Only the owner's click on
// the ask tool's "spend" card writes here (ui/server/features/tasks/tasks-store.setup.js), and the
// write only adds commands, never removes one: removing one is the owner's own edit by hand.
import path from "node:path";
import {
  normalizeActionPolicy,
  readProjectSetting,
  readProjectSettingStrict,
  writeProjectSettings,
} from "./project-settings.js";
import { projectSettingsFile } from "./project-paths.js";
import { ownerBoardDir } from "./workspace.js";

/** The key inside `policy` that marks the owner's answer. */
export const SPEND_ANSWERED_KEY = "spendPatternsAnswered";
/** The shortest command kept: the gate matches a pattern as a substring of every word a runner
 * gets, so "ai" would match "main" or "email". */
export const MIN_SPEND_COMMAND = 3;
/** The card's buttons: save the listed commands, or answer that none costs money. */
export const SAVE_SPEND = "Save these commands";
export const NO_SPEND = "None of them";

/** What the settings say: a list is set, the owner answered with none, or the question is open.
 * @typedef {{ state: "set", patterns: string[] } | { state: "answered", at: string } | { state: "unasked" }} SpendAnswer */

/** The `policy` object of the settings, `{}` when absent; null when it is there but no object.
 * @param {unknown} p the raw `policy` value @returns {Record<string, unknown> | null} */
function policyObject(p) {
  if (p === undefined) return {};
  return p !== null && typeof p === "object" && !Array.isArray(p)
    ? /** @type {Record<string, unknown>} */ (p)
    : null;
}

/** The owner's answer as the project's settings hold it. @param {string} projectDir
 * @returns {SpendAnswer} */
export function readSpendAnswer(projectDir) {
  const policy = policyObject(readProjectSetting(projectDir, "policy")) ?? {};
  const patterns = normalizeActionPolicy(policy).spendPatterns;
  if (patterns.length) return { state: "set", patterns };
  const at = policy[SPEND_ANSWERED_KEY];
  return typeof at === "string" && at ? { state: "answered", at } : { state: "unasked" };
}

/** A line break, a control character, an invisible format character or any other character
 * Unicode marks as default-ignorable (drawn as nothing, e.g. U+115F, U+FE0F): the card shows one
 * command per line, so such a command would show as something else than what is saved. */
const HIDDEN_CHAR = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;

/** Why `commands` is no list the card may carry, or "": each a string of at least
 * MIN_SPEND_COMMAND characters after trimming, with no HIDDEN_CHAR.
 * @param {unknown} commands @returns {string} */
export function spendCommandsProblem(commands) {
  if (!Array.isArray(commands)) return "commands must be a list of strings";
  const list = /** @type {unknown[]} */ (commands);
  const short = list.find((c) => typeof c !== "string" || c.trim().length < MIN_SPEND_COMMAND);
  if (short !== undefined)
    return `the command ${JSON.stringify(short)} is shorter than ${MIN_SPEND_COMMAND} characters; a short pattern would match ordinary commands`;
  const hidden = list.find((c) => HIDDEN_CHAR.test(String(c)));
  if (hidden === undefined) return "";
  return `the command ${JSON.stringify(hidden)} contains a line break or another control or invisible character; name each command on its own, as plain text`;
}

/** Record the owner's answer in `projectDir`: `commands` added to `policy.spendPatterns` (never one
 * removed), the mark set to `at`, every other key of `policy` and of the file kept. "" when written,
 * else why not. @param {string} projectDir @param {string[]} commands @param {string} at
 * @returns {string} */
export function writeSpendAnswer(projectDir, commands, at) {
  const bad = spendCommandsProblem(commands);
  if (bad) return bad;
  let raw;
  try {
    raw = readProjectSettingStrict(projectDir, "policy"); // a file it cannot read is never replaced
  } catch (e) {
    return /** @type {Error} */ (e).message;
  }
  const policy = policyObject(raw);
  if (!policy) return `${projectSettingsFile(projectDir)}: "policy" is not an object`;
  const kept = normalizeActionPolicy(policy).spendPatterns;
  const added = commands.map((c) => c.trim()).filter((c) => !kept.includes(c));
  const spendPatterns = [...new Set([...kept, ...added])];
  const ok = writeProjectSettings(projectDir, {
    policy: { ...policy, spendPatterns, [SPEND_ANSWERED_KEY]: at },
  });
  return ok ? "" : `${projectSettingsFile(projectDir)} could not be written`;
}

/** The folder a "spend" card's click writes in: the card's project, only when that project
 * answers on this board (`boardDir`, the server's ownerBoardDir); else null and nothing is saved.
 * @param {unknown} project the card's `project` @param {string} boardDir @returns {string | null} */
export function spendTarget(project, boardDir) {
  if (typeof project !== "string" || !path.isAbsolute(project)) return null;
  const board = ownerBoardDir(project, { lenient: true });
  return path.resolve(board) === path.resolve(boardDir) ? project : null;
}
