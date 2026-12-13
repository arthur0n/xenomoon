// The owner's continue turn (#168). Continue writes `<project>/.xenomoon/continue-note.json`
// `{ id, at }` before the pause ends (F19); the turn goes to each live session, and the first one
// that reads it removes the note; with no live session the next session start carries it. A newer
// pause deletes the note and drops the turns not yet read (F16): the newest pause wins.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { projectTasksFile } from "../../../lib/project-paths.js";
import { parseJSON } from "../../../lib/json.js";
import { settlePush } from "../../core/turn-end.js";

/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */
/** @typedef {{ id: string, at: string }} ContinueNote */

/** The continue turn's text: one constant. */
export const CONTINUE_TEXT =
  "[Continue] The owner's pause is over. If you were waiting, go ahead. " +
  "If you were not doing anything, that is fine: there is nothing to do.";

/** The note file, beside pause.json. @param {string} projectDir @returns {string} */
export const notePath = (projectDir) =>
  path.join(path.dirname(projectTasksFile(projectDir)), "continue-note.json");

/** The note, or null when there is none or it cannot be read.
 * @param {string} projectDir @returns {ContinueNote | null} */
export function readNote(projectDir) {
  try {
    const raw = /** @type {{ id?: unknown, at?: unknown } | null} */ (
      parseJSON(readFileSync(notePath(projectDir), "utf8"))
    );
    if (typeof raw?.id !== "string" || !raw.id) return null;
    return { id: raw.id, at: typeof raw.at === "string" ? raw.at : "" };
  } catch {
    return null;
  }
}

/** Write a new note (a new id each time). @param {string} projectDir @param {string} at ISO
 * @returns {ContinueNote} */
export function writeNote(projectDir, at) {
  const note = { id: randomUUID(), at };
  const file = notePath(projectDir);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(note, null, 2)}\n`);
  return note;
}

/** Remove the note when it is still the one with `id` (a later continue's note stays).
 * @param {string} projectDir @param {string} id */
export function removeNote(projectDir, id) {
  if (readNote(projectDir)?.id === id) rmSync(notePath(projectDir), { force: true });
}

/** Every continue turn made: its project and note id. @type {WeakMap<object, { projectDir: string, id: string }>} */
const turns = new WeakMap();
/** The continue turns pushed and not yet read. @type {Set<object>} */
const unread = new Set();

/** A continue turn for note `id`: CONTINUE_TEXT, then `extra` (the sync hold kickoff) when given.
 * @param {string} projectDir @param {string} id @param {string | null} [extra]
 * @returns {SDKUserMessage} */
export function continueTurn(projectDir, id, extra = null) {
  const text = extra ? `${CONTINUE_TEXT}\n\n${extra}` : CONTINUE_TEXT;
  /** @type {SDKUserMessage} */
  const turn = {
    type: "user",
    parent_tool_use_id: null,
    message: { role: "user", content: [{ type: "text", text }] },
  };
  turns.set(turn, { projectDir, id });
  unread.add(turn);
  return turn;
}

/** A newer pause: delete the note and drop the project's continue turns not yet read; a dropped
 * turn is settled in its inbox's push count at once (it never gets a result, #168).
 * @param {string} projectDir */
export function cancelContinue(projectDir) {
  rmSync(notePath(projectDir), { force: true });
  for (const turn of unread) {
    if (turns.get(turn)?.projectDir !== projectDir) continue;
    unread.delete(turn);
    settlePush(turn);
  }
}

/** The read side of a session's inbox: a dropped continue turn is skipped; a continue turn read
 * removes its note; every other message passes unchanged.
 * @template T @param {AsyncIterable<T>} inbox @returns {AsyncGenerator<T>} */
export async function* readContinueTurns(inbox) {
  for await (const message of inbox) {
    const turn = turns.get(/** @type {object} */ (message));
    if (turn) {
      if (!unread.delete(/** @type {object} */ (message))) continue; // dropped by a newer pause
      removeNote(turn.projectDir, turn.id);
    }
    yield message;
  }
}
