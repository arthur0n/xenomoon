// The issue of op "flow" / "next" read against the board (#265), before the op runs (tasks-store.js
// flowOp), and an objective tag's issue. The board comes in; the project's repos and the read of
// their issue lists come in as functions (ctx), so tests fake them.
import { MULTI_REPO_KEYS, parseIssueRef, resolveIssue } from "../../../lib/issue-ref.js";
import { flowIssueOf } from "../../../lib/flow-key.js";
import { ownListRepos } from "../../../lib/github-context.js";
import { findIssueHome } from "./issue-lists.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./issue-lists.js").ListRepo} ListRepo */
/** @typedef {import("./issue-lists.js").IssueHome} IssueHome */
/** `repos`: the project's repos with their own issue lists (ownListRepos); `home`: the list read of
 * a new bare number (findIssueHome). No repo is read while the switch (MULTI_REPO_KEYS) is off.
 * @typedef {{ repos?: () => ListRepo[], home?: (number: string, repos: ListRepo[]) => IssueHome }} IssueCtx */

/** @param {unknown} e */
const message = (e) => (e instanceof Error ? e.message : String(e));

/** A bare key a flow task on the board already has, open or Done (a flow opened before keys). */
const onBoard = (/** @type {Task[]} */ list, /** @type {string} */ key) =>
  list.some((t) => t.kind === "flow" && flowIssueOf(t) === key);

/** Op "flow" / "next" with its issue found on the board by resolveIssue (#265): `12`, `#12` and the
 * board's key read as one, a number two open flows share is refused naming them, a repo key is
 * refused while they are off or outside a multi-repo project. A NEW flow (op "flow", no slice) with
 * a bare number no flow on the board has, in a project of 2+ repos with own lists: the lists are
 * read (ctx.home) and the flow gets its repo key, or the op is refused. No issue, or no number, goes
 * on as given (the op's own refusal).
 * @template {{ op: string, issue?: string | number, slice?: unknown, waitsFor?: unknown }} O
 * @param {Task[]} list @param {O} op @param {IssueCtx} [ctx] @returns {{ op: O } | { error: string }} */
export function resolvedFlowOp(list, op, ctx = {}) {
  if (op.issue == null || op.issue === "") return { op };
  const ref = parseIssueRef(op.issue); // null: no number, resolveIssue's "not-an-issue"
  if (!ref) return { op };
  /** @param {string} why */
  const refused = (why) => ({ error: `op "${op.op}" refused: ${why}` });
  const repos = MULTI_REPO_KEYS ? readRepos(ctx) : [];
  if ("error" in repos) return refused(repos.error);
  const names = repos.map((x) => x.name);
  const r = resolveIssue(op.issue, { board: list, repos: names });
  if (!r.ok) return refused(r.error);
  const waits = waitsForOf(list, op, names);
  if ("error" in waits) return refused(waits.error);
  const read = !ref.repo && !r.task && isNewFlow(list, op, r.key) && repos.length > 1;
  const home = read ? (ctx.home ?? findIssueHome)(ref.number, repos) : { key: r.key };
  return "error" in home ? refused(home.error) : { op: { ...op, ...waits, issue: home.key } };
}

/** Op "flow"'s `waitsFor` read as its issue is, with the same repo names (#265): a typed `"x#1"`
 * is checked against the project's repos here, so the flow machine keeps it as given (waitsForKey).
 * `{}` when there is no `waitsFor` or no number in it (the machine's own refusal).
 * @param {Task[]} list @param {{ waitsFor?: unknown }} op @param {string[]} repos
 * @returns {{ waitsFor?: string } | { error: string }} */
function waitsForOf(list, op, repos) {
  const raw = op.waitsFor;
  if (typeof raw !== "string" && typeof raw !== "number") return {};
  if (!parseIssueRef(raw)) return {};
  const r = resolveIssue(raw, { board: list, repos });
  return r.ok ? { waitsFor: r.key } : { error: `"waitsFor" ${r.error}` };
}

/** Op "flow" that would start a new flow of `key`: no slice mark, and no flow task of that key on
 * the board, open or Done (a flow opened before keys keeps its bare number).
 * @param {Task[]} list @param {{ op: string, slice?: unknown }} op @param {string} key */
const isNewFlow = (list, op, key) => op.op === "flow" && op.slice == null && !onBoard(list, key);

/** ctx.repos read, or why it cannot be. @param {IssueCtx} ctx
 * @returns {ListRepo[] | { error: string }} */
function readRepos(ctx) {
  try {
    return ctx.repos?.() ?? [];
  } catch (e) {
    return { error: `the project's repos cannot be read: ${message(e)}` };
  }
}

/** The IssueCtx of the project at `dir`: its repos with own lists (THROWS when they cannot be
 * read: the op is refused) and their list read under `deps` (the move's PublishDeps).
 * @param {string} dir @param {import("./issue-lists.js").ListDeps} [deps] @returns {IssueCtx} */
export const projectIssueCtx = (dir, deps) => ({
  repos: () => ownListRepos(dir),
  home: (number, repos) => findIssueHome(number, repos, deps),
});

/** A tag entry as the issue the objective tag keeps (#265): a bare number (`84`, `"84"`, `"#84"`) as
 * the number; a repo key (`"x#84"`) as its text, only where resolveIssue takes it (keys on, one of
 * the project's repos); anything else, or a number past a safe integer → undefined (refused).
 * @param {unknown} raw @param {{ repos: () => string[] }} ctx
 * @returns {number | string | undefined} */
export function tagIssue(raw, { repos }) {
  const ref = typeof raw === "number" || typeof raw === "string" ? parseIssueRef(raw) : null;
  if (!ref) return undefined;
  if (!ref.repo) return Number(ref.number);
  const names = MULTI_REPO_KEYS ? repos() : [];
  return resolveIssue(ref.key, { board: [], repos: names }).ok ? ref.key : undefined;
}
