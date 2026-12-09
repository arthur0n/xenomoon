// First-boot onboarding kickoff — one-shot, per project. The flag lives in the project's
// `.xenomoon/settings.json` (missing = not onboarded); the first session to connect (when the bound project already has a Claude
// life) gets ONE injected turn telling the orchestrator to load the `project-onboarding`
// skill — the UI session has
// the plugins loaded, so the command exists there with full tooling (forms + the promotions
// board). The flag flips immediately (kickoff fires once); the skill stays manually
// re-runnable any time.
// While the install's sync hold is there (ui/lib/repo-sync.js, #151 row 13) every session's first
// message also carries its list and asks the owner's go, whether or not onboarding ran.
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  PROJECT_DIR,
  FRAMEWORK_DIR,
  FRAMEWORK_PLUGIN_DIR,
  getOnboarded,
  markOnboarded,
} from "./config.js";
import { holdLine, readSyncHold } from "../../lib/repo-sync.js";

/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */

/** One POSIX shell word: single-quoted, each `'` written as `'\\''`. @param {string} s */
const shellWord = (s) => `'${s.replaceAll("'", "'\\''")}'`;

/** The sync hold part of the first message, or null when there is no hold file.
 * @param {string} projectDir @param {string} [frameworkDir] tests @returns {string | null} */
export function syncHoldKickoff(projectDir, frameworkDir = FRAMEWORK_DIR) {
  const hold = readSyncHold(projectDir);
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

/** Push the session's kickoff turn: the sync hold when its file is there, and the onboarding
 * kickoff on the first boot of an existing-Claude project. Nothing when neither applies.
 * @param {(msg: SDKUserMessage) => void} push
 * @param {{ projectDir?: string, onboarded?: () => boolean, mark?: () => void }} [deps] tests */
export function maybeKickoffOnboarding(push, deps = {}) {
  const { projectDir = PROJECT_DIR, onboarded = getOnboarded, mark = markOnboarded } = deps;
  const hold = syncHoldKickoff(projectDir);
  const onboard =
    !onboarded() &&
    (existsSync(path.join(projectDir, "CLAUDE.md")) ||
      existsSync(path.join(projectDir, ".claude")));
  // One-shot: this fires BEFORE the run can succeed, so the kickoff names a concrete file as
  // well as the skill — a model that cannot resolve the skill would otherwise skip onboarding
  // permanently, with nothing to retry it.
  if (onboard) mark();
  const text = [hold, onboard ? onboardingText() : null].filter(Boolean).join("\n\n");
  if (!text) return;
  push({
    type: "user",
    parent_tool_use_id: null,
    message: { role: "user", content: [{ type: "text", text }] },
  });
}
