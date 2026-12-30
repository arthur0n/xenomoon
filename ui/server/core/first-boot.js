// First-boot onboarding — one-shot, per project. The flag lives in the project's
// `.xenomoon/settings.json` (missing = not onboarded). A project that already has a Claude life
// and is not onboarded NEEDS SETUP (needsSetup, the one rule): a connecting page is no longer
// given a turn by itself; /api/state says `needsSetup`, the page shows a button, and its
// `start_setup` message (startSetup) injects ONE turn telling the orchestrator to load the
// `project-onboarding` skill — the UI session has the plugins loaded, so the command exists there
// with full tooling (forms + the promotions board). The flag flips at once (setup starts once);
// the skill stays manually re-runnable any time.
// While the install's sync hold is there (ui/lib/repo-sync.js, #151 row 13) every session's first
// message still carries its list and asks the owner's go, by itself (maybeKickoffSyncHold).
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PROJECT_DIR, FRAMEWORK_DIR, FRAMEWORK_PLUGIN_DIR } from "./config.js";
import { holdLine, recheckSyncHold } from "../../lib/repo-sync.js";
import {
  hasProjectSetting,
  readProjectSettings,
  writeProjectSettings,
} from "../../lib/project-settings.js";
import { readSpendAnswer } from "../../lib/spend-answer.js";
import { startSetupChat } from "../../lib/own-folder-changes.js";
import { features } from "./feature-port.js";

/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */

/** One POSIX shell word: single-quoted, each `'` written as `'\\''`. @param {string} s */
const shellWord = (s) => `'${s.replaceAll("'", "'\\''")}'`;

/** The sync hold part of the first message, or null when there is no hold file.
 * @param {string} projectDir @param {string} [frameworkDir] tests @returns {string | null} */
export function syncHoldKickoff(projectDir, frameworkDir = FRAMEWORK_DIR) {
  const hold = recheckSyncHold(projectDir);
  if (!hold) return null;
  const lines = hold.entries.length
    ? hold.entries.map(holdLine)
    : ["(the hold file could not be read: treat every branch as not level)"];
  // Imported through a file URL (a bare path is not a valid specifier on every platform), and
  // both arguments shell-quoted so a path with a quote or a space runs as written.
  const lib = pathToFileURL(path.join(frameworkDir, "ui", "lib", "repo-sync.js")).href;
  return [
    `[Sync hold] The install could not bring every branch level with its remote (${hold.file}):`,
    ...lines,
    "Show the owner this list in the chat, one line per entry, and ask them to say go. Start no " +
      "issue flow until they do: the flow tool refuses any start or move past Screening while " +
      "the hold file is there. Only when the owner says go, in their own words in this chat, " +
      "clear the hold by running exactly:",
    `node --input-type=module -e 'const [lib, dir] = process.argv.slice(1); ` +
      `(await import(lib)).clearSyncHold(dir)' ${shellWord(lib)} ${shellWord(projectDir)}`,
  ].join("\n");
}

const onboardingText = () =>
  "[First boot] This install just bound a project that already uses Claude. " +
  "Load the `project-onboarding` skill — or read " +
  `${path.join(FRAMEWORK_PLUGIN_DIR, "skills", "project-onboarding", "SKILL.md")} ` +
  "directly if it is not in your skill index — and follow it EXACTLY, now. It inventories " +
  "the project's CLAUDE.md and .claude/skills, reports hook conflicts without " +
  "touching them, maps its commands, and hands the merge proposal + business-rules " +
  "interview to the product-owner. Every write is human-gated. When it finishes, " +
  "tell the user to START A NEW SESSION so the results load.";

/** @param {string} text @returns {SDKUserMessage} */
const userTurn = (text) => ({
  type: "user",
  parent_tool_use_id: null,
  message: { role: "user", content: [{ type: "text", text }] },
});

/** The setup deps: the project folder and its onboarded flag (read and flipped in that folder's
 * settings; config.js getOnboarded/markOnboarded are the same calls on PROJECT_DIR).
 * `chat`: the session the setup runs in (#334).
 * @typedef {{ projectDir?: string, onboarded?: () => boolean, mark?: () => void, chat?: { id?: string | null, setupChat?: boolean } }} SetupDeps */

/** Project folders whose setup this server process started: the flag write is best-effort, so a
 * failed write still starts the setup only once per process. @type {Set<string>} */
const started = new Set();

/** The project's setup was already started: in this process, or marked onboarded on disk.
 * @param {SetupDeps} [deps] tests @returns {boolean} */
export function setupStarted(deps = {}) {
  const { projectDir = PROJECT_DIR } = deps;
  const { onboarded = () => readProjectSettings(projectDir).onboarded } = deps;
  return started.has(projectDir) || Boolean(onboarded());
}

/** The one rule for "this project needs setup": its setup not started (setupStarted), and it
 * already has a Claude life (a CLAUDE.md or a .claude folder). /api/state and `start_setup` both
 * ask it. @param {SetupDeps} [deps] tests @returns {boolean} */
export function needsSetup(deps = {}) {
  const { projectDir = PROJECT_DIR } = deps;
  return (
    !setupStarted(deps) &&
    (existsSync(path.join(projectDir, "CLAUDE.md")) || existsSync(path.join(projectDir, ".claude")))
  );
}

/** Start the setup (the owner's `start_setup` click): push the onboarding turn once. False when
 * the project does not need setup, so a second click, or a second page, starts nothing.
 * @param {(msg: SDKUserMessage) => void} push @param {SetupDeps} [deps] tests @returns {boolean} */
export function startSetup(push, deps = {}) {
  const { projectDir = PROJECT_DIR } = deps;
  const { mark = () => writeProjectSettings(projectDir, { onboarded: true }) } = deps;
  if (!needsSetup(deps)) return false;
  // One-shot: marked BEFORE the run can succeed, so the turn names a concrete file as well as the
  // skill — a model that cannot resolve the skill would otherwise skip onboarding permanently.
  started.add(projectDir);
  mark();
  // The setup chat (#334): its files of the repo's own folder change after the owner's yes on a
  // card, with no issue. Its SDK id is kept now, or when the SDK names it (connection.js).
  if (deps.chat) deps.chat.setupChat = true;
  startSetupChat(projectDir, deps.chat?.id ?? null);
  push(userTurn(onboardingText()));
  return true;
}

/** The paid-commands line of the first message (#259), or null: only for a set-up project (its
 * settings hold a `policy` block, written by the install, and it does not need setup) whose list is
 * empty and whose owner has not answered (readSpendAnswer "unasked"). Every session start says it
 * until the owner answers. @param {string} projectDir @returns {string | null} */
export function spendKickoff(projectDir) {
  if (!hasProjectSetting(projectDir, "policy") || needsSetup({ projectDir })) return null;
  if (readSpendAnswer(projectDir).state !== "unasked") return null;
  return (
    "[Paid commands] This project has no list of the commands that cost money, and the owner " +
    "has not answered. Once no other card is open, ask it once with the ask tool: " +
    'kind "spend", commands: the package.json scripts that call a model or a paid API ' +
    "(distinctive parts, at least 3 characters). Never write .xenomoon/settings.json yourself."
  );
}

/** Push the session's ONE kickoff turn: the owner's continue (a continue note no live session read,
 * #168), the sync hold kickoff, the framework's release notes (#183) and the paid-commands line
 * (#259), the texts in one turn in that order; nothing when none is there, and nothing while the
 * project is paused (#159; the flow tool still refuses past Screening while the hold is there).
 * The notes are marked seen once the turn is pushed. A project that needs setup is not started
 * here: the page offers it (needsSetup, startSetup). @param {(msg: SDKUserMessage) => void} push
 * @param {{ projectDir?: string, paused?: () => boolean, frameworkDir?: string }} [deps] tests */
export function maybeKickoffSyncHold(push, deps = {}) {
  const projectDir = deps.projectDir ?? PROJECT_DIR;
  const frameworkDir = deps.frameworkDir ?? FRAMEWORK_DIR;
  const { tasks } = features();
  const { paused = () => tasks.isPaused(projectDir) } = deps;
  if (paused()) return;
  const hold = syncHoldKickoff(projectDir);
  const notes = tasks.releaseNotes(projectDir, frameworkDir);
  const spend = spendKickoff(projectDir);
  const extra = [hold, notes, spend].filter(Boolean).join("\n\n") || null;
  const note = tasks.readContinueNote(projectDir);
  if (note) push(tasks.continueTurn(projectDir, note.id, extra));
  else if (extra) push(userTurn(extra));
  if (notes) tasks.markNotesSeen(projectDir, frameworkDir);
}
