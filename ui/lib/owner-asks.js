// The owner's typed texts as <project>/.xenomoon/owner-requests.json keeps them, read without the
// server (#331): `issuekit new --owner-said` runs in an agent's shell. The file has two parts, each
// per SDK session id: `sessions`, the requests that say a route's word (#319, #324), and `asks`, the
// texts that ask to open an issue (#331), with a limit of their own so neither pushes out the other.
// Only ui/server/core/owner-requests.js writes the file. Read-only here.
import { readFileSync } from "node:fs";
import { projectOwnerRequestsFile } from "./project-paths.js";
import { asksToOpenIssue, namesSetupOf } from "./setup-files.js";

/** One kept text: when it was typed and its words. @typedef {{ at: string, text: string }} OwnerRequest */
/** The parts of the file; `typed`: the owner's last typed messages, whatever they say (#334).
 * @typedef {"sessions" | "asks" | "typed"} OwnerPart */

/** The most texts that ask to open an issue kept per session. */
export const KEEP_ASKS = 10;
/** The most typed messages kept per session (#334). */
export const KEEP_TYPED = 10;

/** One saved text, or null when it is not one. @param {unknown} v @returns {OwnerRequest | null} */
function requestFrom(v) {
  const r = /** @type {Partial<OwnerRequest> | null} */ (v);
  return r && typeof r.at === "string" && typeof r.text === "string"
    ? { at: r.at, text: r.text }
    : null;
}

/** One part of the file, each session's newest `keep` texts, oldest session first; none when the
 * file or the part is missing or bad. @param {string} dir @param {OwnerPart} part @param {number} keep
 * @returns {Map<string, OwnerRequest[]>} */
export function readOwnerPart(dir, part, keep) {
  try {
    const raw = /** @type {unknown} */ (
      JSON.parse(readFileSync(projectOwnerRequestsFile(dir), "utf8"))
    );
    const sessions = /** @type {Record<string, unknown> | null} */ (raw)?.[part];
    if (!sessions || typeof sessions !== "object" || Array.isArray(sessions)) return new Map();
    return new Map(
      Object.entries(sessions).map(([id, list]) => [
        id,
        (Array.isArray(list) ? list : [])
          .map(requestFrom)
          .filter((r) => r !== null)
          .slice(-keep),
      ]),
    );
  } catch {
    return new Map();
  }
}

/** Spaces folded, for a word-for-word compare. @param {string} s */
const flat = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** The texts of `texts` that hold `words` word for word (spaces folded), at word borders: "bug" is
 * not in "debugger" (#324). @param {unknown} words @param {OwnerRequest[]} texts @returns {OwnerRequest[]} */
export function textsHolding(words, texts) {
  const w = typeof words === "string" ? flat(words) : "";
  if (!w) return [];
  const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])${esc}(?![\\p{L}\\p{N}_])`, "u");
  return texts.filter((r) => re.test(flat(r.text)));
}

/** Whether `words`, given with `issuekit new --owner-said`, are the owner's own words of chat `id`
 * that ask to open an issue: they ask it themselves, and one text he typed in that chat, kept in
 * the `asks` part, holds them and names a setup file of the issue's `changes` lines (`lines`).
 * `text`: his whole message.
 * @param {{ words: unknown, id: string | undefined, dir: string | undefined, lines: unknown }} a
 * @returns {{ ok: true, text: string } | { ok: false, why: string }} */
export function ownerSaidCheck({ words, id, dir, lines }) {
  const said = typeof words === "string" ? words.trim() : "";
  if (!said) return { ok: false, why: "--owner-said is empty: copy the owner's words" };
  if (!asksToOpenIssue(said)) return { ok: false, why: `"${said}" does not ask to open an issue` };
  if (!id || !dir)
    return { ok: false, why: "this shell has no chat to read the owner's words from" };
  const mine = readOwnerPart(dir, "asks", KEEP_ASKS).get(id) ?? [];
  const holding = textsHolding(said, mine);
  if (!holding.length)
    return {
      ok: false,
      why: `"${said}" is not words the owner typed in this chat to open an issue`,
    };
  // His message must be about these files: it names one of the setup files of the `changes` lines.
  const typed = holding.filter((t) => namesSetupOf(t.text, lines)).at(-1);
  if (!typed)
    return {
      ok: false,
      why: `the owner's message with "${said}" names none of the files of this issue's changes lines`,
    };
  return { ok: true, text: typed.text };
}
