// issuekit — the ONE writer of a record comment on a GitHub issue (issue #114).
//
// A record comment is a comment whose first line is the hidden mark `markOf(kind)` (see
// ui/lib/issue-texts.js). `upsertComment` replaces the record of that kind, or creates it when
// there is none. The body always travels as a JSON request body on stdin (`gh api --input -`),
// never through a shell string or an argv value.

import { gh as realGh } from "./issuekit-lib.js";
import { markOf, kindOf } from "../../lib/issue-texts.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */
/** @typedef {(args: string[], opts?: { input?: string, allowFail?: boolean }) => RunResult} GhFn */
/** @typedef {{ repo: string, issue: number | string, kind: string, body: string,
 *   id?: number | string | null }} UpsertInput */
/** @typedef {{ id: string, created: boolean } | { error: string }} UpsertResult */

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** gh's stderr on one line, shortened. @param {RunResult} r */
const oneLine = (r) => {
  const s = (r.err || r.out || "no output").replace(/\s+/g, " ").trim();
  return s.length > 200 ? `${s.slice(0, 197)}...` : s;
};

/** @param {string} what @param {RunResult} r */
const ghError = (what, r) => ({
  error: `gh failed to ${what}: ${oneLine(r)}. Check \`gh auth status\` and that the repo and issue exist, then run it again.`,
});

/** @param {RunResult} r */
const isNotFound = (r) => /HTTP 404|Not Found/i.test(`${r.err} ${r.out}`);

/** @param {string} raw @returns {unknown} */
const parse = (raw) => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/** @param {unknown} v @returns {string | null} */
const idOf = (v) => {
  const id = v && typeof v === "object" ? /** @type {{ id?: unknown }} */ (v).id : undefined;
  return typeof id === "number" || (typeof id === "string" && /^\d+$/.test(id)) ? String(id) : null;
};

/** The refusal for bad input, or null. @param {UpsertInput} input @returns {string | null} */
function inputError({ repo, issue, kind, body }) {
  if (typeof repo !== "string" || !REPO_RE.test(repo))
    return `repo "${String(repo)}" is not owner/name: pass the repository as owner/name, e.g. octo/app.`;
  if (!/^[1-9]\d*$/.test(String(issue)))
    return `issue "${String(issue)}" is not a positive integer: pass the issue number, e.g. 114.`;
  let mark;
  try {
    mark = markOf(kind);
  } catch (e) {
    return /** @type {Error} */ (e).message;
  }
  if (typeof body !== "string" || !body.startsWith(mark))
    return `the body does not start with the mark ${mark}: render it with the record text helpers (ui/lib/issue-texts.js) so its first line is the mark.`;
  return null;
}

/**
 * The oldest comment of the issue whose mark is `kind`, `{ id: null }` when none, or a gh error.
 * @param {string} repo @param {string} issue @param {string} kind @param {GhFn} gh
 * @returns {{ id: string | null } | { error: string }}
 */
function findRecord(repo, issue, kind, gh) {
  const r = gh(["api", `repos/${repo}/issues/${issue}/comments`, "--paginate", "--slurp"], {
    allowFail: true,
  });
  if (r.status !== 0) return ghError(`list the comments of ${repo}#${issue}`, r);
  const pages = parse(r.out || "[]");
  if (!Array.isArray(pages))
    return { error: `gh returned no comment list for ${repo}#${issue}: run it again.` };
  const ids = /** @type {unknown[]} */ (pages.flat())
    .filter((c) => kindOf(/** @type {{ body?: unknown }} */ (c)?.body) === kind)
    .map(idOf)
    .filter((id) => id !== null)
    .sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
  return { id: ids[0] ?? null };
}

/**
 * Whether saved comment `id` may be replaced: GET it and require that it is on THIS issue
 * (`issue_url` ends with `/repos/<repo>/issues/<issue>`) and carries the mark of `kind`.
 * `{ ok: false }` (deleted, foreign issue, other kind, unmarked) sends the caller to the
 * find-by-mark path; a gh failure other than 404 is an error and nothing is written.
 * @param {string} repo @param {string} issue @param {string} kind @param {string} id @param {GhFn} gh
 * @returns {{ ok: boolean } | { error: string }}
 */
function savedUsable(repo, issue, kind, id, gh) {
  const r = gh(["api", `repos/${repo}/issues/comments/${id}`], { allowFail: true });
  if (r.status !== 0)
    return isNotFound(r) ? { ok: false } : ghError(`read comment ${id} on ${repo}`, r);
  const c = /** @type {{ issue_url?: unknown, body?: unknown } | null} */ (parse(r.out));
  const url = typeof c?.issue_url === "string" ? c.issue_url.toLowerCase() : "";
  const onIssue = url.endsWith(`/repos/${repo}/issues/${issue}`.toLowerCase());
  return { ok: onIssue && kindOf(c?.body) === kind };
}

/**
 * PATCH comment `id`. `{ missing: true }` when GitHub answers 404 (the comment was deleted).
 * @param {string} repo @param {string} id @param {string} payload @param {GhFn} gh
 * @returns {{ id: string, created: false } | { missing: true } | { error: string }}
 */
function patch(repo, id, payload, gh) {
  const r = gh(["api", "-X", "PATCH", `repos/${repo}/issues/comments/${id}`, "--input", "-"], {
    input: payload,
    allowFail: true,
  });
  if (r.status === 0) return { id, created: false };
  if (isNotFound(r)) return { missing: true };
  return ghError(`replace comment ${id} on ${repo}`, r);
}

/**
 * Create or replace the record comment of `kind` on `repo#issue`.
 *  (1) `id` given: GET it; only a comment on this issue marked `kind` is PATCHed. Any other
 *      (deleted, another issue, another kind, a person's unmarked comment) falls through to (2)
 *      and is never written.
 *  (2) the oldest comment marked `kind` is PATCHed; none → a new comment is POSTed.
 * Refusals return `{ error }` and write nothing.
 * @param {UpsertInput} input @param {GhFn} [gh] @returns {UpsertResult}
 */
export function upsertComment(input, gh = realGh) {
  const bad = inputError(input);
  if (bad) return { error: bad };
  const { repo, kind, body } = input;
  const issue = String(input.issue);
  const payload = JSON.stringify({ body });
  const given = input.id == null ? "" : String(input.id);
  if (/^\d+$/.test(given)) {
    const usable = savedUsable(repo, issue, kind, given, gh);
    if ("error" in usable) return usable;
    if (usable.ok) {
      const p = patch(repo, given, payload, gh);
      if (!("missing" in p)) return p;
    }
  }
  const found = findRecord(repo, issue, kind, gh);
  if ("error" in found) return found;
  if (found.id) {
    const p = patch(repo, found.id, payload, gh);
    if ("missing" in p)
      return {
        error: `comment ${found.id} on ${repo}#${issue} vanished while it was replaced: run it again.`,
      };
    return p;
  }
  const r = gh(["api", "-X", "POST", `repos/${repo}/issues/${issue}/comments`, "--input", "-"], {
    input: payload,
    allowFail: true,
  });
  if (r.status !== 0) return ghError(`create a comment on ${repo}#${issue}`, r);
  const id = idOf(parse(r.out));
  if (!id)
    return {
      error: `gh created a comment on ${repo}#${issue} but returned no id: look at the issue, then run it again.`,
    };
  return { id, created: true };
}
