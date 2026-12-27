// The gh calls of the record comment writer (moved out of issuekit-record.js, #294): read every
// marked comment of an issue, POST a new comment, PATCH one by id. The body always travels as a
// JSON request body on stdin (`gh api --input -`).
import { kindOf } from "../../lib/issue-texts.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */
/** @typedef {(args: string[], opts?: { input?: string, allowFail?: boolean, timeout?: number }) => RunResult} GhFn */

/** gh's stderr on one line, shortened. @param {RunResult} r */
export const oneLine = (r) => {
  const s = (r.err || r.out || "no output").replace(/\s+/g, " ").trim();
  return s.length > 200 ? `${s.slice(0, 197)}...` : s;
};

/** @param {string} what @param {RunResult} r */
export const ghError = (what, r) => ({
  error: `gh failed to ${what}: ${oneLine(r)}. Check \`gh auth status\` and that the repo and issue exist, then run it again.`,
});

/** @param {RunResult} r */
export const isNotFound = (r) => /HTTP 404|Not Found/i.test(`${r.err} ${r.out}`);

/** @param {string} raw @returns {unknown} */
export const parse = (raw) => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/** @param {unknown} v @returns {string | null} */
export const idOf = (v) => {
  const id = v && typeof v === "object" ? /** @type {{ id?: unknown }} */ (v).id : undefined;
  return typeof id === "number" || (typeof id === "string" && /^\d+$/.test(id)) ? String(id) : null;
};

/**
 * Every comment of the issue whose first line is a record mark, oldest first: its id, kind and
 * body (null when it is not a string), or a gh error.
 * @param {string} repo @param {string} issue @param {GhFn} gh
 * @returns {{ id: string, kind: string, body: string | null }[] | { error: string }}
 */
export function markedComments(repo, issue, gh) {
  const r = gh(["api", `repos/${repo}/issues/${issue}/comments`, "--paginate", "--slurp"], {
    allowFail: true,
  });
  if (r.status !== 0) return ghError(`list the comments of ${repo}#${issue}`, r);
  const pages = parse(r.out || "[]");
  if (!Array.isArray(pages))
    return { error: `gh returned no comment list for ${repo}#${issue}: run it again.` };
  return /** @type {Array<{ body?: unknown }>} */ (pages.flat())
    .flatMap((c) => {
      const id = idOf(c);
      const kind = kindOf(c?.body);
      return id && kind ? [{ id, kind, body: typeof c.body === "string" ? c.body : null }] : [];
    })
    .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
}

/**
 * PATCH comment `id`. `{ missing: true }` when GitHub answers 404 (the comment was deleted).
 * @param {string} repo @param {string} id @param {string} payload @param {GhFn} gh
 * @returns {{ id: string, created: false } | { missing: true } | { error: string }}
 */
export function patch(repo, id, payload, gh) {
  const r = gh(["api", "-X", "PATCH", `repos/${repo}/issues/comments/${id}`, "--input", "-"], {
    input: payload,
    allowFail: true,
  });
  if (r.status === 0) return { id, created: false };
  if (isNotFound(r)) return { missing: true };
  return ghError(`replace comment ${id} on ${repo}`, r);
}

/**
 * POST a new comment (body as JSON on stdin) and return its id.
 * @param {string} repo @param {string} issue @param {string} payload @param {GhFn} gh
 * @returns {{ id: string, created: boolean } | { error: string }}
 */
export function post(repo, issue, payload, gh) {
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
