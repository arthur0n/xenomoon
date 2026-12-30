// The owner's typed requests that say a route's word: bug or outage (#319), small (#324). Each
// typed turn of the owner (user_input) with one of those words is kept on the live session (`ls.ownerRequests`) and saved
// per SDK session id in <project>/.xenomoon/owner-requests.json (the newest KEEP_SESSIONS sessions,
// KEEP_REQUESTS requests each), so a resumed chat still has them. A card answer or a text the page
// makes is no user_input and is never kept. Only this module writes the file: an agent's edit of it
// is refused (ui/lib/project-paths.js STATE_NAMES). The tasks tool's routes are taken only for a
// request found here (routeCheck). A typed turn that asks to open an issue is kept apart, under
// `asks`, with its own limit (#331): `issuekit new --owner-said` reads it (ui/lib/owner-asks.js).
import { mkdirSync } from "node:fs";
import path from "node:path";
import { writeAtomic } from "../../lib/install-config.js";
import { issueLabel, parseIssueRef } from "../../lib/issue-ref.js";
import { projectOwnerRequestsFile } from "../../lib/project-paths.js";
import { KEEP_ASKS, KEEP_TYPED, readOwnerPart, textsHolding } from "../../lib/owner-asks.js";
import { asksToOpenIssue } from "../../lib/setup-files.js";
import { PROJECT_DIR } from "./config.js";

/** One kept request: when it was typed and its words. @typedef {import("../../lib/owner-asks.js").OwnerRequest} OwnerRequest */
/** @typedef {import("../../lib/owner-asks.js").OwnerPart} OwnerPart */
/** What these functions need of a live session: its SDK id, its kept requests and its texts that
 * ask to open an issue (#331) (a LiveSession fits).
 * `ownerTyped`: the owner's last typed messages (#334).
 * @typedef {{ id?: string | null, ownerRequests?: OwnerRequest[], ownerAsks?: OwnerRequest[], ownerTyped?: OwnerRequest[] }} RequestsHolder */

export const KEEP_SESSIONS = 50;
export const KEEP_REQUESTS = 20;

/** @param {string} words the alternatives of one route's word @returns {RegExp} */
const wordOf = (words) => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${words})(?![\\p{L}\\p{N}_])`, "iu");

/** The routes of the tasks tool and the words that start each (#319, #324): bug or outage, also as
 * bugs or outages; small. `said`: the words as a refusal names them. */
export const ROUTE_WORDS = Object.freeze({
  bug: { re: wordOf("bugs?|outages?"), said: "bug or outage" },
  small: { re: wordOf("small"), said: "small" },
});
/** @typedef {keyof typeof ROUTE_WORDS} RouteName */

/** Whether `text` says a word of `route`. @param {RouteName} route @param {unknown} text
 * @returns {boolean} */
export const saysRoute = (route, text) =>
  typeof text === "string" && ROUTE_WORDS[route].re.test(text);

/** Whether `text` says bug or outage. @param {unknown} text @returns {boolean} */
export const saysBug = (text) => saysRoute("bug", text);

/** Whether `text` says a word of any route. @param {unknown} text */
const saysAnyRoute = (text) =>
  Object.keys(ROUTE_WORDS).some((r) => saysRoute(/** @type {RouteName} */ (r), text));

/** Every saved session of `part`, oldest first; none when the file is missing or bad. `sessions`:
 * the route requests; `asks`: the texts that ask to open an issue (#331), kept apart so neither
 * pushes out the other. @param {string} dir @param {OwnerPart} [part] @returns {Map<string, OwnerRequest[]>} */
const readAll = (dir, part = "sessions") => readOwnerPart(dir, part, keepOf(part));

/** The most texts kept per session in `part`. @param {OwnerPart} part */
const keepOf = (part) =>
  part === "asks" ? KEEP_ASKS : part === "typed" ? KEEP_TYPED : KEEP_REQUESTS;

/** The saved requests of SDK session `id`; none for no id, no entry or a bad file.
 * @param {string | null} id @param {string} [dir] @returns {OwnerRequest[]} */
export function readOwnerRequests(id, dir = PROJECT_DIR) {
  return (id ? readAll(dir).get(id) : undefined) ?? [];
}

/** The saved texts of SDK session `id` that ask to open an issue (#331): a resumed chat keeps
 * them, so its next ask is added to them, never written over them.
 * @param {string | null} id @param {string} [dir] @returns {OwnerRequest[]} */
export function readOwnerAsks(id, dir = PROJECT_DIR) {
  return (id ? readAll(dir, "asks").get(id) : undefined) ?? [];
}

/** Save `list` under `id` in `part` as the newest entry; only the newest KEEP_SESSIONS stay. The
 * other part is written back as it was. @param {string} id @param {OwnerRequest[]} list
 * @param {string} dir @param {OwnerPart} [part] @returns {boolean} */
function saveRequests(id, list, dir, part = "sessions") {
  const all = {
    sessions: readAll(dir, "sessions"),
    asks: readAll(dir, "asks"),
    typed: readAll(dir, "typed"),
  };
  const mine = all[part];
  mine.delete(id);
  mine.set(id, list.slice(-keepOf(part)));
  const kept = (/** @type {Map<string, OwnerRequest[]>} */ m) =>
    Object.fromEntries([...m].slice(-KEEP_SESSIONS));
  try {
    const file = projectOwnerRequestsFile(dir);
    mkdirSync(path.dirname(file), { recursive: true });
    const parts = { sessions: kept(all.sessions), asks: kept(all.asks), typed: kept(all.typed) };
    const text = JSON.stringify(parts, null, 2) + "\n";
    return "ok" in writeAtomic(file, text);
  } catch {
    return false;
  }
}

/** The owner's typed turn (user_input): kept when it says a route's word (ROUTE_WORDS), and apart
 * when it asks to open an issue (#331, `ownerAsks`); saved when the session has an id.
 * @param {RequestsHolder} holder @param {unknown} text
 * @param {string} [now] @param {string} [dir] */
export function noteOwnerText(holder, text, now = new Date().toISOString(), dir = PROJECT_DIR) {
  // Every typed message, in a list of its own (#334): the owner's order in the chat opens files.
  if (typeof text === "string" && text.trim()) {
    const typed = [...(holder.ownerTyped ?? []), { at: now, text }];
    holder.ownerTyped = typed.slice(-KEEP_TYPED);
    if (holder.id) saveRequests(holder.id, holder.ownerTyped, dir, "typed");
  }
  if (asksToOpenIssue(text)) {
    const asks = [...(holder.ownerAsks ?? []), { at: now, text: String(text) }];
    holder.ownerAsks = asks.slice(-KEEP_ASKS);
    if (holder.id) saveRequests(holder.id, holder.ownerAsks, dir, "asks");
  }
  if (!saysAnyRoute(text)) return;
  const list = [...(holder.ownerRequests ?? []), { at: now, text: String(text) }];
  holder.ownerRequests = list.slice(-KEEP_REQUESTS);
  if (holder.id) saveRequests(holder.id, holder.ownerRequests, dir);
}

/** Save the session's requests and asks under its id once the SDK names it (connection.js
 * onSessionId), so a text typed before that is kept under this session's own id.
 * @param {RequestsHolder} holder @param {string} [dir] */
export function saveRequestsOnId(holder, dir = PROJECT_DIR) {
  if (holder.id && holder.ownerRequests?.length) saveRequests(holder.id, holder.ownerRequests, dir);
  if (holder.id && holder.ownerAsks?.length) saveRequests(holder.id, holder.ownerAsks, dir, "asks");
  if (holder.id && holder.ownerTyped?.length)
    saveRequests(holder.id, holder.ownerTyped, dir, "typed");
}

/** The owner's last typed messages of SDK session `id` (#334): none for no id or no entry.
 * @param {string | null | undefined} id @param {string} [dir] @returns {OwnerRequest[]} */
export function readOwnerTyped(id, dir = PROJECT_DIR) {
  return (id ? readAll(dir, "typed").get(id) : undefined) ?? [];
}

/** The owner's typed texts that hold `request` word for word (ui/lib/owner-asks.js textsHolding). */
const typedHolding = textsHolding;

/** The route a request for issue `issue` takes (#324): `asked`, except that small wins when one of
 * the owner's typed texts that hold the request AND are about this issue (forIssue: it names it, or
 * names none) says small as a word (both words given: small). Another issue's text never decides.
 * @param {{ asked: RouteName, request: unknown, issue: string | number, requests: OwnerRequest[], home?: string[] }} a
 * @returns {RouteName} */
export function routeFor({ asked, request, issue, requests, home = [] }) {
  const mine = forIssue(typedHolding(request, requests), issue, home);
  return mine.some((r) => saysRoute("small", r.text)) ? "small" : asked;
}

/** The texts of `texts` about issue `issue`: each names it (same number and, when the text writes a
 * repo, that repo is one of `home`) or names no issue at all. @param {OwnerRequest[]} texts
 * @param {string | number} issue @param {string[]} home @returns {OwnerRequest[]} */
function forIssue(texts, issue, home) {
  const n = parseIssueRef(issue)?.number ?? String(issue);
  /** @param {NamedIssue} r */
  const isTarget = (r) => r.number === n && (r.repo === null || home.includes(r.repo));
  return texts.filter((t) => {
    const rs = issuesOf(t.text);
    return !rs.length || rs.some(isTarget);
  });
}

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
 * Whether issue `issue` may take `route` (default bug, #319; small, #324) with `request`: the
 * request is not empty, it says the route's word (ROUTE_WORDS), it is the owner's own typed words
 * (inside one of `requests`, spaces folded),
 * and one of the typed texts that hold it names `issue` or names no issue at all (the whole text is
 * read, not the fragment). A named issue is `issue` when its number is the same and, when the text
 * writes a repo, that repo is one of `home`: the names the target's repo goes by (`x`, `acme/x`,
 * lower-cased; none known: a reference with a repo never matches). `{ ok: false, why }` names the
 * check that failed.
 * @param {{ route?: RouteName, request?: unknown, issue: string | number, requests: OwnerRequest[], home?: string[] }} a
 * @returns {{ ok: true } | { ok: false, why: string }}
 */
export function routeCheck({ route = "bug", request, issue, requests, home = [] }) {
  const text = typeof request === "string" ? request.trim() : "";
  if (!text) return { ok: false, why: "no request was given: copy the owner's words in `request`" };
  // The fragment says a route's word; which route is the owner's whole text's (routeFor, below).
  if (!saysAnyRoute(text))
    return { ok: false, why: `the request does not say ${ROUTE_WORDS[route].said}` };
  const holding = typedHolding(text, requests);
  if (!holding.length)
    return { ok: false, why: "the request is not words the owner typed in this chat" };
  // The owner's whole typed text must say the route's word as a word ("smaller" does not, #324).
  const typed = holding.filter((r) => saysRoute(route, r.text));
  if (!typed.length)
    return { ok: false, why: `the owner's typed text does not say ${ROUTE_WORDS[route].said} as a word` }; // prettier-ignore
  // The whole typed text decides the issue, not the fragment copied from it.
  if (forIssue(typed, issue, home).length) return { ok: true };
  const all = [...new Set(typed.flatMap((r) => issuesOf(r.text)).map(named))].join(", ");
  return { ok: false, why: `the owner's request names ${all}, not ${issueLabel(issue)}` };
}
