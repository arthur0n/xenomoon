// The issue of op "flow" / "next" read against the board (#265), before the op runs (tasks-store.js
// flowOp), and an objective tag's issue. The board comes in; the project's repos come in as a
// function (ctx), so tests fake them. No issue list is read: the orchestrator gives the repo (#283).
import { MULTI_REPO_KEYS, parseIssueRef, resolveIssue } from "../../../lib/issue-ref.js";
import { flowIssueOf } from "../../../lib/flow-key.js";
import { ownListRepos } from "../../../lib/github-context.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** A repo of the project with its own issue list (ownListRepos): its name (the key prefix) and its
 * `owner/name` (null: no source of the one order, workspace.js repoInOrder, names one).
 * @typedef {{ name: string, slug: string | null }} ListRepo */
/** `repos`: the project's repos with their own issue lists (ownListRepos). No repo is read while the
 * switch (MULTI_REPO_KEYS) is off. @typedef {{ repos?: () => ListRepo[] }} IssueCtx */
/** A number-only flow given its repo (#283): its key `from` becomes `to`; `home` is the repo's
 * `owner/name`, the repo its How far cards are kept with (null: no remote names it, the cards keep
 * theirs). @typedef {{ from: string, to: string, home: string | null }} IssueRename */

/** @param {unknown} e */
const message = (e) => (e instanceof Error ? e.message : String(e));

/** A key a flow task on the board already has, open or Done (a flow opened before keys). */
const onBoard = (/** @type {Task[]} */ list, /** @type {string} */ key) =>
  list.some((t) => t.kind === "flow" && flowIssueOf(t) === key);

/** Op "flow" / "next" with its issue found on the board by resolveIssue (#265): `12`, `#12` and the
 * board's key read as one, a number two open flows share is refused naming them, a repo key is
 * refused while they are off or outside a multi-repo project. With `repo` (#283) the key is
 * `repo#N` (repoKey); a number-only flow of N is then renamed (`rename`, op "flow" only). A NEW
 * flow with a bare number and no repo, in a project of 2+ repos with own lists: refused, as no list
 * is searched. No issue, or no number, goes on as given (the op's own refusal).
 * @template {{ op: string, issue?: string | number, repo?: unknown, slice?: unknown, waitsFor?: unknown }} O
 * @param {Task[]} list @param {O} op @param {IssueCtx} [ctx]
 * @returns {{ op: O, rename?: IssueRename } | { error: string }} */
export function resolvedFlowOp(list, op, ctx = {}) {
  if (op.issue == null || op.issue === "") return { op };
  const ref = parseIssueRef(op.issue); // null: no number, resolveIssue's "not-an-issue"
  if (!ref) return { op };
  /** @param {string} why */
  const refused = (why) => ({ error: `op "${op.op}" refused: ${why}` });
  const repos = MULTI_REPO_KEYS ? readRepos(ctx) : [];
  if ("error" in repos) return refused(repos.error);
  const read = op.repo != null ? withRepo(list, op, ref, repos) : withoutRepo(list, op, ref, repos);
  return "error" in read ? refused(read.error) : read;
}

/** resolvedFlowOp with `repo` (#283): the key repoKey names, and its `waitsFor`.
 * @template {{ op: string, repo?: unknown, waitsFor?: unknown }} O
 * @param {Task[]} list @param {O} op @param {import("../../../lib/issue-ref.js").IssueRef} ref
 * @param {ListRepo[]} repos @returns {{ op: O, rename?: IssueRename } | { error: string }} */
function withRepo(list, op, ref, repos) {
  const keyed = repoKey(list, op, ref, repos);
  if ("error" in keyed) return keyed;
  const names = repos.map((x) => x.name);
  const waits = waitsForOf(list, op, names);
  if ("error" in waits) return waits;
  const { key, rename } = keyed;
  return { op: { ...op, ...waits, issue: key }, ...(rename ? { rename } : {}) };
}

/** resolvedFlowOp with no `repo`: resolveIssue on the board (#265), and a new bare number refused
 * where the repos keep their own lists (#283: no list is searched).
 * @template {{ op: string, issue?: string | number, slice?: unknown, waitsFor?: unknown }} O
 * @param {Task[]} list @param {O} op @param {import("../../../lib/issue-ref.js").IssueRef} ref
 * @param {ListRepo[]} repos @returns {{ op: O } | { error: string }} */
function withoutRepo(list, op, ref, repos) {
  const names = repos.map((x) => x.name);
  const r = resolveIssue(op.issue, { board: list, repos: names });
  if (!r.ok) return { error: r.error };
  const waits = waitsForOf(list, op, names);
  if ("error" in waits) return waits;
  const homeless = !ref.repo && !r.task && names.length > 1 && isNewFlow(list, op, r.key);
  return homeless ? { error: noRepo(ref.number, names) } : { op: { ...op, ...waits, issue: r.key } }; // prettier-ignore
}

/** Why a new bare number with no repo is refused where the repos keep their own lists (#283): no
 * list is searched, so the orchestrator gives the repo. @param {string} n @param {string[]} names */
const noRepo = (n, names) =>
  `issue #${n} names no repo, and this project's repos keep their own issue lists (${names.join(", ")}). Send its repo with it, e.g. {op:"flow", issue:${n}, repo:"${names[0]}"}; ask the owner once if you do not know it.`;

/** The key op `op` means with its `repo` (#283): `repo#N`, never another repo's flow, and no list
 * is read. Refused: a project of one repo or one shared list, a repo it does not have, `x#N` with
 * another repo (a repo never changes), and N and repo#N both on the board (the owner removes one).
 * A number-only flow of N on the board, open or Done, is renamed by op "flow" (op "next" reads it).
 * @param {Task[]} list @param {{ op: string, repo?: unknown }} op
 * @param {import("../../../lib/issue-ref.js").IssueRef} ref @param {ListRepo[]} repos
 * @returns {{ key: string, rename?: IssueRename } | { error: string }} */
function repoKey(list, op, ref, repos) {
  if (repos.length < 2)
    return {
      error: `"repo" is given, and this project has one repo or one shared issue list. Send the issue without "repo".`,
    };
  const given = String(op.repo).trim().toLowerCase();
  const home = repos.find((x) => x.name.toLowerCase() === given);
  const key = home ? parseIssueRef(`${home.name}#${ref.number}`)?.key : undefined;
  if (!home || !key)
    return {
      error: `"repo" "${String(op.repo)}" is not one of this project's repos (${repos.map((x) => x.name).join(", ")}).`,
    };
  if (ref.repo && ref.key !== key)
    return {
      error: `issue "${ref.key}" names repo "${ref.repo}", and "repo" is "${home.name}": an issue's repo never changes. Send the issue's own repo.`,
    };
  const bare = onBoard(list, ref.number);
  if (bare && onBoard(list, key))
    return {
      error: `#${ref.number} and ${key} are both on the board. The owner removes the one that is not meant from the board; then send it again.`,
    };
  if (!bare) return { key };
  if (op.op !== "flow") return { key: ref.number };
  return { key, rename: { from: ref.number, to: key, home: home.slug } };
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
 * read: the op is refused). @param {string} dir @returns {IssueCtx} */
export const projectIssueCtx = (dir) => ({ repos: () => ownListRepos(dir) });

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
