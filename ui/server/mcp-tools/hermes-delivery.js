// Hermes delivery: what reaches the Hive when a run ends. A delivered answer is parked in an
// UNVERIFIED research file and the Hive gets only its path, a short preview and the order to run
// the fact-checker; a run that did not deliver gets a fallback turn and a debrief-queue line.
import { appendFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { PROJECT_DIR } from "../core/config.js";
import {
  hermesLoginState,
  isLocalGateway,
  isLostLogin,
} from "../integrations/hermes/hermes-login.js";
import { hermesLoginCommand } from "../integrations/hermes/hermes-profile.js";
import { writeRunFile } from "./run-file.js";

/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** @typedef {import("../../lib/hermes-personas.js").HermesPersona} HermesPersona */
/** @typedef {(profile: string) => Promise<{ state: string, command: string }>} LoginProbe */

/** Start of the reason a run gets when its failure is a lost Hermes login. */
export const LOGIN_GONE = "the Hermes login is gone";

/** Infra/config fault — a BROKEN TOOL (gateway down, bad request, missing model, lost login),
 * as opposed to a run that genuinely produced no result (timeout, approval stall). The two
 * classes get opposite guidance: fix-and-surface vs fall-back-to-a-native-researcher.
 * @param {string} reason */
export const isInfraFault = (reason) =>
  reason.startsWith(LOGIN_GONE) ||
  /HTTP \d|Hermes \d{3}\b|fetch failed|did not accept|ECONNREFUSED/i.test(reason);

/** The login command when a failure is a lost login, else null. The FULL error text is read
 * (never the cut display text); when it names no lost login, a LOCAL gateway gets one probe and
 * "logged out" counts as lost. A remote gateway is never probed. A failing probe is no answer.
 * @param {string} errorText @param {string} apiUrl @param {string} profile
 * @param {LoginProbe} [probe] @returns {Promise<string | null>} */
export async function lostLoginCommand(errorText, apiUrl, profile, probe = hermesLoginState) {
  if (isLostLogin(errorText)) return hermesLoginCommand(profile);
  if (!isLocalGateway(apiUrl)) return null;
  try {
    const login = await probe(profile);
    return login.state === "logged out" ? login.command : null;
  } catch {
    return null;
  }
}

/** What the Hive is told when the Hermes login is gone: a broken tool, the exact command.
 * @param {string} command @returns {string} */
export function lostLoginGuidance(command) {
  return (
    `The Hermes login is gone. Tell the human to run this command, then try again:\n${command}\n` +
    "This is a BROKEN TOOL: do NOT call mcp__ui__hermes again and do NOT dispatch the " +
    "xenomoon:researcher agent instead."
  );
}

/** Deterministically log a Hermes failure to the project's debrief queue — the signal must
 * outlive the offer (a forgotten follow-up loses nothing; a debrief run drains the queue).
 * Best-effort: a failed write never breaks the failure delivery itself.
 * @param {string} runId @param {string} reason */
export function queueHermesFailure(runId, reason) {
  try {
    if (!existsSync(PROJECT_DIR)) return; // no bound project (tests, trunk) — nowhere to queue
    const dir = path.join(PROJECT_DIR, ".xenomoon");
    mkdirSync(dir, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    appendFileSync(
      path.join(dir, "debrief-queue.md"),
      `- ${day} · hermes run ${runId} · ${isInfraFault(reason) ? "infra-fault" : "no-result"} · ${reason.slice(0, 160)}\n`,
    );
  } catch {
    /* queue write is best-effort */
  }
}

/** The one rule after a failed Hermes research run, the same in every failed-run text. */
export const NARROWER_THEN_RESEARCHER =
  "After a failed Hermes run, make ONE new mcp__ui__hermes call with a narrower question; " +
  "if that fails too, dispatch the xenomoon:researcher agent.";

/** Start of the reason the watcher gives when the answer file cannot be written. */
export const SAVE_FAILED = "answer could not be saved";

/** What the Hive is told after a run that did not deliver, by the cause of the failure; a lost
 * login (`loginCommand` set) names the command. @param {string} reason
 * @param {string | null} [loginCommand] @returns {string} */
export function failedRunGuidance(reason, loginCommand = null) {
  if (loginCommand) return lostLoginGuidance(loginCommand);
  if (isInfraFault(reason)) {
    return (
      "This is a BROKEN TOOL, not a missing result: the error is diagnosable (gateway down, " +
      "bad request, missing config). READ it, surface it to the human with the likely fix — " +
      "do NOT silently substitute a researcher for a broken gateway, and do NOT re-dispatch " +
      "the same run until the cause is confirmed fixed. (This failure was already appended to " +
      ".xenomoon/debrief-queue.md.)"
    );
  }
  if (reason.startsWith(SAVE_FAILED)) {
    return (
      "Hermes answered, but the answer file could not be written: this is not a research " +
      "failure. Fix the cause named in the error (folder, permissions, disk) and surface it to " +
      "the human; do not send the question again. (Failure appended to .xenomoon/debrief-queue.md.)"
    );
  }
  return `${NARROWER_THEN_RESEARCHER} (Failure appended to .xenomoon/debrief-queue.md.)`;
}

/** The synthetic user turn that tells the Hive a fired run did NOT deliver (failed, timed out, or
 * stalled on an approval gate). Re-enters the session like a user message so the Hive acts on
 * `failedRunGuidance` instead of waiting forever.
 * @param {string} runId @param {HermesPersona} persona @param {string} reason
 * @param {string | null} [loginCommand] @returns {SDKUserMessage} */
export function fallbackTurn(runId, persona, reason, loginCommand = null) {
  const guidance = failedRunGuidance(reason, loginCommand);
  return {
    type: "user",
    parent_tool_use_id: null,
    message: {
      role: "user",
      content: [
        {
          type: "text",
          text: `[Hermes · ${persona.name} — run ${runId} did NOT deliver findings: ${reason}]\n\n${guidance}`,
        },
      ],
    },
  };
}

/** Decide what a polled run state means. A completed run with an empty or whitespace-only answer
 * delivered nothing, so it ends as a failure. A failed or cancelled run also carries its FULL
 * `error` text (the `reason` is cut for display), so a lost login is found anywhere in it.
 * @param {Record<string, unknown> | null} state
 * @returns {{ kind: "pending" } | { kind: "approval" } |
 *   { kind: "completed", output: string } | { kind: "ended", reason: string, error?: string }} */
export function classifyRun(state) {
  const status = typeof state?.status === "string" ? state.status.toLowerCase() : "";
  if (status.includes("approval")) return { kind: "approval" };
  if (status === "completed") {
    const out = state?.output;
    const output = typeof out === "string" ? out : out == null ? "" : JSON.stringify(out);
    if (!output.trim()) return { kind: "ended", reason: "completed but the answer was empty" };
    return { kind: "completed", output };
  }
  if (status === "failed" || status === "cancelled" || status === "canceled") {
    const error = typeof state?.error === "string" ? state.error : "";
    const why = error ? ` — ${error.slice(0, 200)}` : "";
    return { kind: "ended", reason: `${status}${why}`, error };
  }
  return { kind: "pending" };
}

export const UNVERIFIED_LINE = "UNVERIFIED until the Verification section says otherwise";
const PREVIEW_LINES = 3;
const PREVIEW_LINE_CHARS = 200;

export const ANSWER_HEADING = "## Answer from Hermes";

/** Is this line a markdown heading (a structural line)? After a leading BOM, zero-width
 * characters, spaces and tabs: one to six "#" then a space or a tab; a CR line end is ignored.
 * The one recogniser for both defang and research_check. @param {string} line */
export const isHeadingLine = (line) =>
  /^(?:\uFEFF|\u200B|\u200C|\u200D|\u2060| |\t)*#{1,6}[ \t]/.test(line.replace(/\r$/, ""));

/** Untrusted text that cannot forge the file's structure: a heading line (`isHeadingLine`) or a
 * line that, trimmed, equals UNVERIFIED_LINE gets a leading "\"; every other line stays
 * byte-identical. @param {string} text @returns {string} */
function defang(text) {
  return text
    .split("\n")
    .map((line) => (isHeadingLine(line) || line.trim() === UNVERIFIED_LINE ? `\\${line}` : line))
    .join("\n");
}

/** The research file's text: the UNVERIFIED line, the question, then Hermes' answer.
 * @param {string} task @param {string} answer @returns {string} */
export function researchFileText(task, answer) {
  return `${UNVERIFIED_LINE}\n\n## Question\n\n${defang(task.trim())}\n\n${ANSWER_HEADING}\n\n${defang(answer.trim())}\n`;
}

/** A file-name segment from a run id: every character outside [A-Za-z0-9_-] becomes "_", so no
 * separator and no ".." reach writeRunFile. @param {string} runId @returns {string} */
export function researchFileName(runId) {
  return `hermes-${runId.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}

/** The turn that tells the Hive an answer arrived: the file path, at most the first three
 * non-empty lines of the answer (each cut to 200 chars), the fact-checker order and the order to
 * send the feedback in the same turn.
 * @param {string} runId @param {HermesPersona} persona @param {string} file @param {string} answer
 * @returns {SDKUserMessage} */
export function deliveryTurn(runId, persona, file, answer) {
  const preview = answer
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, PREVIEW_LINES)
    .map((l) => `> ${l.slice(0, PREVIEW_LINE_CHARS)}`)
    .join("\n");
  return {
    type: "user",
    parent_tool_use_id: null,
    message: {
      role: "user",
      content: [
        {
          type: "text",
          text:
            `[Hermes · ${persona.name} — run ${runId} delivered an answer, saved UNVERIFIED to ${file}]\n\n` +
            `First lines:\n${preview}\n\n` +
            `Dispatch the xenomoon:fact-checker agent on ${file}, in the foreground, before using anything from it. ` +
            `When it returns, in the same turn, call mcp__ui__hermes_feedback with run ${runId} and your verdict: it settles this file.`,
        },
      ],
    },
  };
}

/** Park a delivered answer in `<project>/.xenomoon/research/` and build the turn that points at
 * it. Throws when the file cannot be written; the caller reports the run as failed.
 * @param {string} runId @param {HermesPersona} persona @param {string} task @param {string} answer
 * @param {string} [projectDir] @returns {{ file: string, turn: SDKUserMessage }} */
export function deliverAnswer(runId, persona, task, answer, projectDir) {
  const text = researchFileText(task, answer);
  const file = writeRunFile("research", researchFileName(runId), text, projectDir);
  return { file, turn: deliveryTurn(runId, persona, file, answer) };
}
