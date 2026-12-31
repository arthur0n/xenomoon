// Whether an open issue of the flow still has work to do (#243): the one rule the turn-end reminder
// (turn-end.js) and the compact hint (compact-hint.js) share, so they never disagree. It takes the
// whole board task, so a later check on the task (a proof run, #241) goes here once for both.

import { features } from "./feature-port.js";
import { heldByOther } from "../../lib/flow-key.js";
import { isLiveId } from "./registry.js";
import { publishOf } from "./publish-runs.js";

/** @typedef {import("../../lib/types.js").Task} Task */
/** The session that asks (#271), by its SDK id (#327): an issue another live session holds is not its work.
 * `isLive` defaults to the session registry. @typedef {{ session?: string, isLive?: (key: string) => boolean }} Own */

/** The registry's answer: is the session with this SDK id still there. */
const registryLive = isLiveId;

/** An open board question about issue `n`: one that names `n`, or names none (a free question
 * carries no issue, so it may be about `n`). A free question counts only for its asker's issues
 * (#271): when it has an asker (`askedBy`) and the issue a holder (`holder`, its `flow.session`),
 * they must be the same session; a question or an issue from before #271 counts as before.
 * @param {Task} t @param {string} n @param {string} [holder] */
export const openQuestionOn = (t, n, holder) =>
  t.kind === "question" &&
  t.status !== "done" &&
  !t.weekly && // the weekly card (#326) waits on the board and holds no issue's work
  (t.issue == null ? !t.askedBy || !holder || t.askedBy === holder : String(t.issue) === n);

/** The issue of an open flow task that is mid-work: its state known, not a step where op next
 * says May stop: yes (`mayStopAt`, the one stop rule, #231), and not blocked (reported once, flow-blocked.js, #159),
 * unless the record is a self-retry push refusal still under its try limit (the agent's work, #177), and
 * not while its publish runs in the background (publish-runs.js, #345); undefined otherwise.
 * The proof run is read first (#241): a proof state is no work after 3 starts or while the run's
 * session still works (`works`); else it is work (Waiting for the proof is no stop, #241).
 * @param {Task} t @param {boolean | undefined} buildOutside @param {(key: string) => boolean} [works] */
function midWorkIssue(t, buildOutside, works) {
  const { isOpenFlow, flowIssueOf, mayStopAt, selfRetryPending, proofStartable } = features().tasks;
  const n = isOpenFlow(t) ? flowIssueOf(t) : undefined;
  const at = t.flow?.at;
  const b = t.flow?.blocked;
  const proof = proofStartable(t, works);
  if (!at || proof === false || mayStopAt(at, buildOutside)) return undefined;
  if (b && !selfRetryPending(b)) return undefined;
  return n !== undefined && publishOf(n) ? undefined : n; // its publish runs: nothing to do meanwhile (#345)
}

/** The issue of board task `t` when it has work to do: mid-work (midWorkIssue), not held by
 * another live session than `own.session` (#271, heldByOther; no `own`: every issue), and no open
 * question on the board that may be about it; undefined otherwise. `buildOutside`: the project is
 * built outside the hub, so an issue at Build is not mid-work here (#191).
 * @param {Task} t @param {Task[]} tasks the whole board @param {boolean | undefined} buildOutside
 * @param {(key: string) => boolean} [works] does the session with this key still work (the proof run's holder)
 * @param {Own} [own] the asking session
 * @returns {string | undefined} */
export function issueWithWork(t, tasks, buildOutside, works, own) {
  const n = midWorkIssue(t, buildOutside, works);
  if (n === undefined) return undefined;
  if (own && heldByOther(tasks, n, own.session, own.isLive ?? registryLive)) return undefined;
  const holder = t.flow?.session;
  return tasks.some((q) => openQuestionOn(q, n, holder)) ? undefined : n;
}

/** True when any open issue of the board has work to do for the asking session (issueWithWork).
 * @param {Task[]} tasks @param {boolean | undefined} buildOutside @param {Own} [own] @returns {boolean} */
export const anyIssueWithWork = (tasks, buildOutside, own) =>
  tasks.some((t) => issueWithWork(t, tasks, buildOutside, undefined, own) !== undefined);
