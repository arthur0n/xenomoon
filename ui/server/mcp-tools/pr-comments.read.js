// The unresolved review comments of an issue's open pull requests (#165), read without a worktree:
// the code repo (gh api, every page), the PRs from `<prefix>/<N>-*`, plus the open develop → main PR once the
// issue's branch is merged into develop (F7/F8). Both GraphQL levels (threads, each thread's
// comments) are paged to the end; any page error refuses the whole read (F3/F4).
import { createHash } from "node:crypto";
import { codeFolder, verbRepos } from "../cli/issuekit-lib.js";
import { issueBranchStart, mainCheckout } from "../cli/issuekit-worktree.js";
import { parseJson } from "./publish-parts.io.js";
import { lanes } from "./publish-parts.pr.js";
import { readWaysOfWorking } from "../../lib/ways-of-working.js";

/** @typedef {import("./publish-parts.io.js").Run} Run */
/** @typedef {{ pr: number, commentId: string, threadId: string, author: string, path: string,
 *   line: number | null, outdated: boolean, body: string, bodySha: string }} PrComment */
/** @typedef {{ pr: number, head: string, comments: PrComment[] }} PrComments */
/** @typedef {{ ok: true, codeDir: string, prs: PrComments[] } | { ok: false, message: string }} ReadResult */
/** Where the issue's PRs live; null when the project has no code repo.
 * @typedef {{ codeDir: string, repo: string, branchStart: string, develop: string, main: string }} PrPlace */

/** sha256 hex of a comment body: the fingerprint a saved row is matched by (F10).
 * @param {string} body */
export const bodySha = (body) => createHash("sha256").update(String(body), "utf8").digest("hex");

/** The default place: the project's main code checkout (as the publish tool finds it), its code
 * repo (`verbRepos`, as the `pr` verb), the issue branch start and the develop/main lanes.
 * @param {string} issue @param {string} projectDir @returns {PrPlace | null} */
export function locatePrs(issue, projectDir) {
  const folder = codeFolder(projectDir);
  let codeDir;
  try {
    codeDir = mainCheckout(folder);
  } catch {
    return null; // not a git repository: no code repo, no pull requests
  }
  const repo = verbRepos({}, codeDir, "pr").code;
  const ways = readWaysOfWorking(projectDir);
  const ctx = /** @type {import("./publish-parts.io.js").PublishCtx} */ (/** @type {unknown} */ ({ ways })); // prettier-ignore
  return { codeDir, repo, branchStart: issueBranchStart(issue, codeDir), ...lanes(ctx) };
}

/** A refusal. @param {string} message @returns {{ ok: false, message: string }} */
const refuse = (message) => ({ ok: false, message });

/** gh's JSON answer, or an Error with gh's words. @param {Run} run @param {string[]} args
 * @param {string} cwd @returns {Promise<unknown>} */
async function gh(run, args, cwd) {
  const r = await run("gh", args, { cwd });
  const out = r.code === 0 ? parseJson(r.stdout) : null;
  if (out === null) throw new Error(`gh ${args.slice(0, 2).join(" ")} failed: ${(r.stderr || r.stdout).trim().slice(0, 400) || `exit ${r.code}`}`); // prettier-ignore
  return out;
}

/** @typedef {{ number: number, head: string, base: string, merged: boolean }} ListedPr */
const PR_FIELDS = ".[] | {number, head: .head.ref, base: .base.ref, merged_at}";

/** Every pull request of a REST list query, all pages (`gh api --paginate` follows GitHub's Link
 * header to the last page; a page error ends gh non-zero), one compact JSON object per line.
 * @param {Run} run @param {PrPlace} p @param {string} query @returns {Promise<ListedPr[]>} */
async function pulls(run, p, query) {
  const args = ["api", "--paginate", `repos/${p.repo}/pulls?${query}&per_page=100`, "--jq", PR_FIELDS]; // prettier-ignore
  const r = await run("gh", args, { cwd: p.codeDir });
  // No output with an error text is a failed list (a jq error can end gh with 0), never "no PRs".
  const silent = !r.stdout.trim() && Boolean(r.stderr?.trim());
  if (r.code !== 0 || silent) throw new Error(`gh api pulls?${query} failed: ${(r.stderr || r.stdout).trim().slice(0, 400) || `exit ${r.code}`}`); // prettier-ignore
  return r.stdout
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => {
      const o = /** @type {{ number?: unknown, head?: unknown, base?: unknown, merged_at?: unknown } | null} */ (parseJson(l)); // prettier-ignore
      const number = Number(o?.number);
      if (!o || !Number.isSafeInteger(number) || number <= 0 || typeof o.head !== "string" || typeof o.base !== "string") throw new Error(`gh api pulls?${query} gave a malformed pull request`); // prettier-ignore
      return { number, head: o.head, base: o.base, merged: typeof o.merged_at === "string" && o.merged_at !== "" }; // prettier-ignore
    });
}

/** The issue's PR numbers: its open ones (every open PR paged), then the open develop → main one
 * when a PR of its branch was merged into develop (every closed PR into develop paged).
 * @param {Run} run @param {PrPlace} p @returns {Promise<number[]>} */
async function prNumbers(run, p) {
  const open = await pulls(run, p, "state=open");
  const prs = open.filter((r) => r.head.startsWith(p.branchStart)).map((r) => r.number);
  if (p.develop !== p.main) {
    const promo = open.filter((r) => r.head === p.develop && r.base === p.main);
    if (promo.length > 0) {
      const closed = await pulls(run, p, `state=closed&base=${encodeURIComponent(p.develop)}`);
      if (closed.some((r) => r.merged && r.head.startsWith(p.branchStart))) prs.push(...promo.map((r) => r.number)); // prettier-ignore
    }
  }
  return [...new Set(prs)];
}

const PAGE = "pageInfo { hasNextPage endCursor }";
const COMMENT = "nodes { id author { login } body }";
const THREADS = `query($owner: String!, $name: String!, $pr: Int!, $after: String) { repository(owner: $owner, name: $name) { pullRequest(number: $pr) { headRefOid reviewThreads(first: 50, after: $after) { ${PAGE} nodes { id isResolved isOutdated path line originalLine comments(first: 50) { ${PAGE} ${COMMENT} } } } } } }`; // prettier-ignore
const MORE = `query($id: ID!, $after: String) { node(id: $id) { ... on PullRequestReviewThread { comments(first: 50, after: $after) { ${PAGE} ${COMMENT} } } } }`; // prettier-ignore

/** @typedef {{ hasNextPage?: unknown, endCursor?: unknown }} PageInfo */
/** @typedef {{ pageInfo?: PageInfo, nodes?: unknown }} Conn */
/** @typedef {{ id?: unknown, author?: { login?: unknown } | null, body?: unknown }} GqlComment */
/** @typedef {{ id?: unknown, isResolved?: unknown, isOutdated?: unknown, path?: unknown, line?: unknown, originalLine?: unknown, comments?: Conn }} GqlThread */

/** The next cursor of a loop (null at the end), or an Error: a next page with an empty cursor, or
 * with a cursor this loop already had, refuses (never a silent stop, never an endless loop).
 * @param {PageInfo} info @param {Set<string>} seen @param {string} what @returns {string | null} */
function nextCursor(info, seen, what) {
  if (!info.hasNextPage) return null;
  const c = info.endCursor;
  if (typeof c !== "string" || c === "") throw new Error(`${what}: a next page with no cursor`);
  if (seen.has(c)) throw new Error(`${what}: GitHub gave the same cursor twice`);
  seen.add(c);
  return c;
}

/** The nodes of a connection and its next cursor (null at the end), or an Error.
 * @param {Conn | undefined} c @param {string} what @param {Set<string>} seen
 * @returns {{ nodes: unknown[], next: string | null }} */
function pageOf(c, what, seen) {
  const info = c?.pageInfo;
  if (!c || !Array.isArray(c.nodes) || !info || typeof info.hasNextPage !== "boolean")
    throw new Error(`${what}: GitHub gave a malformed page`);
  return { nodes: c.nodes, next: nextCursor(info, seen, what) };
}

/** gh api graphql with its variables (`-F` typed, `-f` raw strings). @param {Run} run
 * @param {string} cwd @param {string} query @param {Record<string, string | number>} vars */
const graphql = (run, cwd, query, vars) =>
  gh(run, ["api", "graphql", "-f", `query=${query}`, ...Object.entries(vars).flatMap(([k, v]) => (typeof v === "number" ? ["-F", `${k}=${v}`] : ["-f", `${k}=${v}`]))], cwd); // prettier-ignore

/** Every comment of a thread: its first page, then its own cursor loop. @param {Run} run
 * @param {string} cwd @param {string} id @param {Conn | undefined} first @returns {Promise<GqlComment[]>} */
async function threadComments(run, cwd, id, first) {
  /** @type {Set<string>} */ const seen = new Set();
  let page = pageOf(first, `thread ${id} comments`, seen);
  const all = [...page.nodes];
  while (page.next) {
    const r = /** @type {{ data?: { node?: { comments?: Conn } } }} */ (await graphql(run, cwd, MORE, { id, after: page.next })); // prettier-ignore
    page = pageOf(r?.data?.node?.comments, `thread ${id} comments`, seen);
    all.push(...page.nodes);
  }
  return /** @type {GqlComment[]} */ (all);
}

/** One entry per comment of an unresolved thread. @param {number} pr @param {GqlThread} t
 * @param {GqlComment[]} comments @returns {PrComment[]} */
function entriesOf(pr, t, comments) {
  const line = typeof t.line === "number" ? t.line : typeof t.originalLine === "number" ? t.originalLine : null; // prettier-ignore
  return comments.map((c) => {
    if (typeof c?.id !== "string" || typeof c.body !== "string") throw new Error(`PR #${pr}: a comment with no id or body`); // prettier-ignore
    const login = c.author?.login;
    return { pr, commentId: c.id, threadId: String(t.id), author: typeof login === "string" ? login : "ghost", path: typeof t.path === "string" ? t.path : "", line, outdated: t.isOutdated === true, body: c.body, bodySha: bodySha(c.body) }; // prettier-ignore
  });
}

/** One page of a PR's review threads with the PR head it was read at. @param {Run} run
 * @param {PrPlace} p @param {number} pr @param {string | null} after @param {Set<string>} seen
 * @returns {Promise<{ sha: string, page: { nodes: unknown[], next: string | null } }>} */
async function threadPage(run, p, pr, after, seen) {
  const [owner = "", name = ""] = p.repo.split("/");
  const vars = { owner, name, pr, ...(after ? { after } : {}) };
  const r = /** @type {{ data?: { repository?: { pullRequest?: { headRefOid?: unknown, reviewThreads?: Conn } } } }} */ (await graphql(run, p.codeDir, THREADS, vars)); // prettier-ignore
  const pull = r?.data?.repository?.pullRequest;
  const sha = typeof pull?.headRefOid === "string" ? pull.headRefOid.toLowerCase() : "";
  if (!sha) throw new Error(`PR #${pr}: GitHub gave no head commit`);
  return { sha, page: pageOf(pull?.reviewThreads, `PR #${pr} review threads`, seen) };
}

/** The PR's head and the comments of its unresolved threads, every page read; the head must stay
 * the same across the thread pages. @param {Run} run @param {PrPlace} p @param {number} pr
 * @returns {Promise<PrComments>} */
async function readPr(run, p, pr) {
  /** @type {PrComment[]} */ const comments = [];
  let head = "";
  /** @type {string | null} */ let after = null;
  /** @type {Set<string>} */ const seen = new Set();
  do {
    const { sha, page } = await threadPage(run, p, pr, after, seen);
    if (head && sha !== head) throw new Error(`PR #${pr}: the head moved during the read`);
    head = sha;
    for (const t of /** @type {GqlThread[]} */ (page.nodes)) {
      if (t?.isResolved !== false) continue;
      if (typeof t.id !== "string") throw new Error(`PR #${pr}: a thread with no id`);
      comments.push(...entriesOf(pr, t, await threadComments(run, p.codeDir, t.id, t.comments)));
    }
    after = page.next;
  } while (after);
  return { pr, head, comments };
}

/** The issue's open PRs and the comments of their unresolved review threads, or a refusal.
 * `locate` replaces the place lookup in tests.
 * @param {{ issue: string | number, projectDir: string, run: Run, locate?: typeof locatePrs }} a
 * @returns {Promise<ReadResult>} */
export async function readPrComments({ issue, projectDir, run, locate = locatePrs }) {
  try {
    const p = locate(String(issue).replace(/^#/, ""), projectDir);
    if (!p) return { ok: true, codeDir: "", prs: [] };
    /** @type {PrComments[]} */ const prs = [];
    for (const n of await prNumbers(run, p)) prs.push(await readPr(run, p, n));
    return { ok: true, codeDir: p.codeDir, prs };
  } catch (e) {
    return refuse(`The review comments could not be read: ${e instanceof Error ? e.message : String(e)}`); // prettier-ignore
  }
}
