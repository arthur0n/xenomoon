// The owner's typed requests that say bug or outage (#319). Each typed turn of the owner
// (user_input) with one of those words is kept on the live session (`ls.ownerRequests`) and saved
// per SDK session id in <project>/.xenomoon/owner-requests.json (the newest KEEP_SESSIONS sessions,
// KEEP_REQUESTS requests each), so a resumed chat still has them. A card answer or a text the page
// makes is no user_input and is never kept. Only this module writes the file: an agent's edit of it
// is refused (ui/lib/project-paths.js STATE_NAMES). The tasks tool's route "bug" is taken only for a
// request found here (routeCheck).
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { writeAtomic } from "../../lib/install-config.js";
import { issueLabel, parseIssueRef } from "../../lib/issue-ref.js";
import { projectOwnerRequestsFile } from "../../lib/project-paths.js";
import { PROJECT_DIR } from "./config.js";

/** One kept request: when it was typed and its words. @typedef {{ at: string, text: string }} OwnerRequest */
/** What these functions need of a live session: its SDK id and its kept requests (a LiveSession fits).
 * @typedef {{ id?: string | null, ownerRequests?: OwnerRequest[] }} RequestsHolder */

export const KEEP_SESSIONS = 50;
export const KEEP_REQUESTS = 20;

/** A word that starts the bug route: bug or outage, also as bugs or outages. */
const BUG_WORD = /(?<![\p{L}\p{N}_])(?:bugs?|outages?)(?![\p{L}\p{N}_])/iu;

/** Whether `text` says bug or outage. @param {unknown} text @returns {boolean} */
export const saysBug = (text) => typeof text === "string" && BUG_WORD.test(text);

/** One saved request, or null when it is not one. @param {unknown} v @returns {OwnerRequest | null} */
function requestFrom(v) {
  const r = /** @type {Partial<OwnerRequest> | null} */ (v);
  return r && typeof r.at === "string" && typeof r.text === "string"
    ? { at: r.at, text: r.text }
    : null;
}

/** Every saved session, oldest first; none when the file is missing or bad.
 * @param {string} dir @returns {Map<string, OwnerRequest[]>} */
function readAll(dir) {
  try {
    const raw = /** @type {unknown} */ (
      JSON.parse(readFileSync(projectOwnerRequestsFile(dir), "utf8"))
    );
    const sessions = /** @type {{ sessions?: unknown } | null} */ (raw)?.sessions;
    if (!sessions || typeof sessions !== "object" || Array.isArray(sessions)) return new Map();
    return new Map(
      Object.entries(sessions).map(([id, list]) => [
        id,
        (Array.isArray(list) ? list : [])
          .map(requestFrom)
          .filter((r) => r !== null)
          .slice(-KEEP_REQUESTS),
      ]),
    );
  } catch {
    return new Map();
  }
}

/** The saved requests of SDK session `id`; none for no id, no entry or a bad file.
 * @param {string | null} id @param {string} [dir] @returns {OwnerRequest[]} */
export function readOwnerRequests(id, dir = PROJECT_DIR) {
  return (id ? readAll(dir).get(id) : undefined) ?? [];
}

/** Save `list` under `id` as the newest entry; only the newest KEEP_SESSIONS stay.
 * @param {string} id @param {OwnerRequest[]} list @param {string} dir @returns {boolean} */
function saveRequests(id, list, dir) {
  const all = readAll(dir);
  all.delete(id);
  all.set(id, list.slice(-KEEP_REQUESTS));
  const kept = [...all].slice(-KEEP_SESSIONS);
  try {
    const file = projectOwnerRequestsFile(dir);
    mkdirSync(path.dirname(file), { recursive: true });
    const text = JSON.stringify({ sessions: Object.fromEntries(kept) }, null, 2) + "\n";
    return "ok" in writeAtomic(file, text);
  } catch {
    return false;
  }
}

/** The owner's typed turn (user_input): kept when it says bug or outage, and saved when the
 * session has an id. @param {RequestsHolder} holder @param {unknown} text @param {string} [now]
 * @param {string} [dir] */
export function noteOwnerText(holder, text, now = new Date().toISOString(), dir = PROJECT_DIR) {
  if (!saysBug(text)) return;
  const list = [...(holder.ownerRequests ?? []), { at: now, text: String(text) }];
  holder.ownerRequests = list.slice(-KEEP_REQUESTS);
  if (holder.id) saveRequests(holder.id, holder.ownerRequests, dir);
}

/** Save the session's requests under its id once the SDK names it (connection.js onSessionId), so
 * a request typed before that is kept under this session's own id. @param {RequestsHolder} holder
 * @param {string} [dir] */
export function saveRequestsOnId(holder, dir = PROJECT_DIR) {
  if (holder.id && holder.ownerRequests?.length) saveRequests(holder.id, holder.ownerRequests, dir);
}

/** Spaces folded, for a word-for-word compare. @param {string} s */
const flat = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** The issues a request names, in the order the alternatives are tried at one place: a link
 * (`…/acme/x/issues/12`, `…/pull/12`), a repo-qualified reference (`acme/x#12`, `x#12`), `#12`,
 * `issue 12` / `issues 12 and 13` (the first number). */
const ISSUE_REF =
  /([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)|((?:[\w.-]+\/)?[\w.-]+)#(\d+)|#(\d+)|\bissues?\s+(\d+)/giu;

/** An issue a request names: its number without leading zeros, and the repo it was written with
 * (`acme/x` or `x`, lower-cased), null when none. @typedef {{ repo: string | null, number: string }} NamedIssue */

/** The issues `text` names. @param {string} text @returns {NamedIssue[]} */
function issuesOf(text) {
  return [...text.matchAll(ISSUE_REF)].map((m) => ({
    repo: (m[1] ?? m[3] ?? "").toLowerCase() || null,
    number: String(Number(m[2] ?? m[4] ?? m[5] ?? m[6])),
  }));
}

/** How a named issue is shown in a refusal. @param {NamedIssue} r */
const named = (r) => `${r.repo ?? ""}#${r.number}`;

/**
 * Whether issue `issue` may take the bug route with `request` (#319): the request is not empty, it
 * says bug or outage, it is the owner's own typed words (inside one of `requests`, spaces folded),
 * and one of the typed texts that hold it names `issue` or names no issue at all (the whole text is
 * read, not the fragment). A named issue is `issue` when its number is the same and, when the text
 * writes a repo, that repo is one of `home`: the names the target's repo goes by (`x`, `acme/x`,
 * lower-cased; none known: a reference with a repo never matches). `{ ok: false, why }` names the
 * check that failed.
 * @param {{ request?: unknown, issue: string | number, requests: OwnerRequest[], home?: string[] }} a
 * @returns {{ ok: true } | { ok: false, why: string }}
 */
export function routeCheck({ request, issue, requests, home = [] }) {
  const text = typeof request === "string" ? request.trim() : "";
  if (!text) return { ok: false, why: "no request was given: copy the owner's words in `request`" };
  if (!saysBug(text)) return { ok: false, why: "the request does not say bug or outage" };
  const words = flat(text);
  const typed = requests.filter((r) => flat(r.text).includes(words));
  if (!typed.length)
    return { ok: false, why: "the request is not words the owner typed in this chat" };
  // The whole typed text decides the issue, not the fragment copied from it.
  const target = parseIssueRef(issue);
  const n = target?.number ?? String(issue);
  /** @param {NamedIssue} r */
  const isTarget = (r) => r.number === n && (r.repo === null || home.includes(r.repo));
  const lists = typed.map((r) => issuesOf(r.text));
  if (lists.some((rs) => !rs.length || rs.some(isTarget))) return { ok: true };
  const all = [...new Set(lists.flat().map(named))].join(", ");
  return { ok: false, why: `the owner's request names ${all}, not ${issueLabel(issue)}` };
}
