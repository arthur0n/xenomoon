// How an issue is named and found (#265). A one-repo project names an issue by its number alone
// (`12`, `#12`); a multi-repo project whose repos keep their own issue lists names it with the repo
// as prefix (`x#12`). The board holds the key: `"12"` (digits, canonicalIssue) or `"x#12"`.
// Pure: the board and the project's repo names come in as arguments (ui/lib imports only ui/lib).
import { canonicalIssue, findOpenFlow, flowIssueOf, isOpenFlow } from "./flow-key.js";

/** @typedef {import("./types.js").Task} Task */
/** A read issue reference: `repo` is null for a bare number; `key` is what the board holds.
 * @typedef {{ repo: string | null, number: string, key: string }} IssueRef */
/** What resolveIssue gives: the key to use and its open flow task, if any; or why it is refused.
 * `reason`: "not-an-issue" (no number), "keys-off" (a repo key while they are off),
 * "not-multi-repo" (a repo key outside a multi-repo project, or a repo it does not have),
 * "ambiguous" (a bare number with two or more open flows).
 * @typedef {{ ok: true, key: string, task?: Task } | { ok: false, reason: "not-an-issue" | "keys-off" | "not-multi-repo" | "ambiguous", error: string }} IssueResolution */

/**
 * THE switch of repo-prefixed keys (`x#12`), on since slice 4 of #265. Off, every `x#N`, and a bare
 * number that only a repo-keyed flow on the board has, is refused. On, a repo key is still refused
 * outside a multi-repo project (resolveKeyed), so a one-repo project behaves as before. It is the
 * one rollback lever; nothing else gates the keys.
 */
export const MULTI_REPO_KEYS = true;

/** `x#12`: a repo name (letters, digits, `.`, `_`, `-`), `#`, the number. */
const KEYED = /^([A-Za-z0-9._-]+)#(\d+)$/;

/** The canonical digits of an issue number (leading zeros dropped, canonicalIssue), or undefined
 * when they are no positive safe integer: a longer digit string rounds in `Number(...)` to another
 * issue, so a card or a change folder would name a different issue. @param {string | undefined} s */
function issueNumber(s) {
  const number = canonicalIssue(s);
  const n = Number(number);
  return number && Number.isSafeInteger(n) && n > 0 && String(n) === number ? number : undefined;
}

/**
 * Reads an issue reference: `12`, `"012"`, `"#12"` or `"x#12"` (the repo name lower-cased, as
 * GitHub repo names are case-blind). Anything else, `0` and a number past a safe integer → null.
 * @param {string | number | null | undefined} raw @returns {IssueRef | null}
 */
export function parseIssueRef(raw) {
  const s = String(raw ?? "").trim();
  const keyed = KEYED.exec(s);
  if (keyed) {
    const repo = String(keyed[1]).toLowerCase();
    const number = issueNumber(keyed[2]);
    return number ? { repo, number, key: `${repo}#${number}` } : null;
  }
  const number = issueNumber(s.startsWith("#") ? s.slice(1) : s);
  return number ? { repo: null, number, key: number } : null;
}

/** How an issue key is shown: `x#12` for a repo key, `#12` otherwise (also for a raw value that is
 * no key, as the text was shown before). @param {string | number} key @returns {string} */
export function issueLabel(key) {
  const ref = parseIssueRef(key);
  if (ref?.repo) return ref.key;
  return `#${ref ? ref.number : String(key)}`;
}

/** An issue as a hint writes it inside a tool call an agent sends back (`{op:"flow", issue:…}`):
 * a repo key quoted (`"x#12"`: `issue:x#12` is no value), anything else as given (`12`, as before).
 * @param {string | number | null | undefined} key @returns {string} */
export function issueArg(key) {
  const ref = parseIssueRef(key);
  return ref?.repo ? JSON.stringify(ref.key) : String(key);
}

/** A board key as the change-folder readers take it: a repo key `x#12` as its text (a number would
 * lose the repo, #265), a bare key as the number, as before.
 * @param {string | number} key @returns {string | number} */
export const folderIssue = (key) => (parseIssueRef(key)?.repo ? String(key) : Number(key));

/** Do two board keys name one issue? The same key; or a number-only key and a repo key with that
 * number, as resolveIssue reads a bare number against a repo-keyed flow and op "flow" with `repo`
 * renames a number-only flow (#283). Two different repos never match.
 * @param {string | number} a @param {string | number} b @returns {boolean} */
export function sameIssue(a, b) {
  const [x, y] = [parseIssueRef(a), parseIssueRef(b)];
  if (!x || x.number !== y?.number) return false;
  return x.key === y?.key || !x.repo || !y?.repo;
}

/** The open flow tasks whose key has the number `number`, each key once, in board order.
 * @param {Task[]} board @param {string} number @returns {{ key: string, task: Task }[]} */
function openFlowsNumbered(board, number) {
  /** @type {Map<string, Task>} */
  const found = new Map();
  for (const t of board) {
    const key = isOpenFlow(t) ? flowIssueOf(t) : undefined;
    if (key && !found.has(key) && parseIssueRef(key)?.number === number) found.set(key, t);
  }
  return [...found].map(([key, task]) => ({ key, task }));
}

/** A repo key checked against the switch and the project's repos.
 * @param {IssueRef} ref @param {Task[]} board @param {string[]} repos @param {boolean} keysOn
 * @returns {IssueResolution} */
function resolveKeyed(ref, board, repos, keysOn) {
  if (!keysOn)
    return {
      ok: false,
      reason: "keys-off",
      error: `issue "${ref.key}" names a repo, and repo-prefixed issues are not on yet. Send the number alone (${ref.number}).`,
    };
  if (repos.length < 2 || !repos.includes(ref.repo ?? ""))
    return {
      ok: false,
      reason: "not-multi-repo",
      error:
        repos.length < 2
          ? `issue "${ref.key}" names a repo, and this project is not a multi-repo project. Send the number alone (${ref.number}).`
          : `issue "${ref.key}" names repo "${ref.repo}", which is not one of this project's repos (${repos.join(", ")}).`,
    };
  const task = findOpenFlow(board, ref.key);
  return task ? { ok: true, key: ref.key, task } : { ok: true, key: ref.key };
}

/**
 * The issue a tool or card means by `raw`, read against the board. A repo key (`x#12`) is taken as
 * it is, inside a multi-repo project only. A bare number: the open flow with exactly that key wins
 * (a flow opened with the number alone); else the one open flow whose key has that number; two or
 * more such flows are refused, naming them; none → the bare key (a new flow).
 * @param {string | number | null | undefined} raw
 * @param {{ board: Task[], repos?: string[], keysOn?: boolean }} ctx `repos`: the repo names of a
 *   multi-repo project whose repos keep their own issue lists (none, or one: not such a project);
 *   `keysOn`: tests only, the switch's value (MULTI_REPO_KEYS)
 * @returns {IssueResolution}
 */
export function resolveIssue(raw, { board, repos = [], keysOn = MULTI_REPO_KEYS }) {
  const ref = parseIssueRef(raw);
  if (!ref)
    return {
      ok: false,
      reason: "not-an-issue",
      error: `issue "${raw}" is not an issue number. Send it as 84 or #84.`,
    };
  if (ref.repo) return resolveKeyed(ref, board, repos, keysOn);
  const exact = findOpenFlow(board, ref.key);
  if (exact) return { ok: true, key: ref.key, task: exact };
  const same = openFlowsNumbered(board, ref.number);
  if (same.length > 1) {
    const names = same.map((f) => f.key).join(", ");
    return {
      ok: false,
      reason: "ambiguous",
      error: `issue #${ref.number} names ${same.length} open flows (${names}). Send the one meant, e.g. ${same[0]?.key}.`,
    };
  }
  const only = same[0];
  if (!only) return { ok: true, key: ref.key };
  if (!keysOn)
    return {
      ok: false,
      reason: "keys-off",
      error: `issue #${ref.number} is open on the board as ${only.key}, and repo-prefixed issues are not on yet.`,
    };
  return { ok: true, key: only.key, task: only.task };
}
