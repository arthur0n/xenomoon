// A number-only flow given its repo (#283): its key N becomes x#N on the board, with all that
// holds it, in one list (renameIssue, pure), stored in one write with the op's move or slice mark,
// or not at all (renamedMove, which tasks-store.js flowOp calls).
// Readers of x#N stay as they are: after the rename, the issue is an x#N issue like any other.
import { fromLegacyTitle } from "./flow-machine.js";
import { flowIssueOf, issueKeyOf } from "./flow-task.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { cardIssue } from "../../../lib/question-preset.js";
import { heldRefusalFor } from "./tasks-store.session.js";
import { withStaged } from "./tasks-store.stage.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./tasks-store.issue.js").IssueRename} IssueRename */

/** `text` with its leading issue label `from` (`#12`, then no digit) as `to` (`x#12`); any other
 * text as it is. @param {string} text @param {string} from @param {string} to */
const relabel = (text, from, to) =>
  text.startsWith(from) && !/^\d/.test(text.slice(from.length))
    ? `${to}${text.slice(from.length)}`
    : text;

/**
 * The board with issue `from` renamed `to`: every flow task of `from` (open, or Done, which Done's
 * exit reopens; a title-only one gets its state), other flows' `waitsFor`, the cards and ASYNC
 * TODOs that name it (a How far card then kept with `home`), and the objective tags. Titles that
 * begin with its label are relabelled. Anything else is the same task.
 * @param {Task[]} list @param {IssueRename} rename @returns {Task[]}
 */
export function renameIssue(list, { from, to, home }) {
  const [was, now] = [issueLabel(from), issueLabel(to)];
  const card = cardIssue(from);
  return list.map((t) => {
    if (t.kind === "flow") return renamedFlow(t, from, to, was, now);
    /** @type {Task} */
    let next = t;
    if (card !== undefined && t.issue !== undefined && cardIssue(t.issue) === card)
      next = {
        ...t,
        issue: to,
        title: relabel(t.title, was, now),
        ...(t.preset === "how-far" && home ? { repo: home } : {}),
      };
    const tag = next.tag;
    if (tag?.issues.some((i) => issueKeyOf(i.issue) === from)) {
      const issues = tag.issues.map((i) => (issueKeyOf(i.issue) === from ? { ...i, issue: to } : i)); // prettier-ignore
      next = { ...next, tag: { ...tag, issues } };
    }
    return next;
  });
}

/** The result of an op on the board. @typedef {{ list: Task[], error?: string, info?: string }} OpResult */

/** `run`: the store's flowOp on a board; `write`: the store's board write.
 * @template O @typedef {{ run: (list: Task[], op: O) => OpResult, write: (list: Task[]) => void }} RenameIo */

/**
 * Op "flow" whose `repo` renames a number-only flow (resolvedFlowOp's `found`: the op on the new key
 * and its `rename`). With a move or a slice mark: `run` on the renamed board, staged
 * (tasks-store.stage.js), so every check reads the new key and its own writes (the slice, a wait
 * card) stay in memory; an accepted op is stored with the rename in ONE write. A refused op never
 * renames: nothing is stored, or, when it wrote a repair (a lost wait card, a budget stop), the op
 * `given` runs again on the old key with no repo, as before #283, and makes it there. With neither:
 * the rename alone, unless another live session holds the issue. The status line opens with the
 * rename.
 * @template {{ issue?: string | number, repo?: unknown, to?: unknown, slice?: unknown, _session?: string }} O
 * @param {Task[]} list @param {O} given @param {{ op: O, rename: IssueRename }} found
 * @param {boolean | undefined} ownerPick the owner's pick: no session hold
 * @param {RenameIo<O>} io @returns {OpResult}
 */
export function renamedMove(list, given, { op, rename }, ownerPick, io) {
  const renamed = renameIssue(list, rename);
  const said = `${issueLabel(rename.from)} is now ${issueLabel(rename.to)} on the board.`;
  if (op.to == null && op.slice == null) {
    const held = heldRefusalFor(renamed, op.issue, ownerPick ? undefined : op._session, 'op "flow"'); // prettier-ignore
    if (held) return { list, error: held };
    io.write(renamed);
    return { list: renamed, info: said };
  }
  const run = withStaged(renamed, () => io.run(renamed, op));
  if (run.res.error)
    return run.wrote ? io.run(list, { ...given, issue: rename.from, repo: undefined }) : { list, error: run.res.error }; // prettier-ignore
  io.write(run.list);
  return { ...run.res, list: run.list, info: run.res.info ? `${said}\n${run.res.info}` : said };
}

/** Flow task `t` with issue `from` as `to`: its own key and title, or its `waitsFor`.
 * @param {Task} t @param {string} from @param {string} to @param {string} was @param {string} now
 * @returns {Task} */
function renamedFlow(t, from, to, was, now) {
  if (flowIssueOf(t) === from) {
    const state = t.flow ?? fromLegacyTitle(t.title);
    if (!state) return t; // a title no state can be read from: left for the owner, as today
    return { ...t, title: relabel(t.title, was, now), flow: { ...state, issue: to } };
  }
  if (t.flow?.waitsFor === from) return { ...t, flow: { ...t.flow, waitsFor: to } };
  return t;
}
