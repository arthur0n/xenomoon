// The running publishes of the project (#345): a publish runs in the background, so nothing else
// owns it. Each one is listed here from its start to its end, in memory only (a restart clears
// the list): its issue, the chat that started it, since when, at which part ("part N of M") and
// its stop. Every running list the server sends carries them (stream.js emitRunning), a session
// holds open while its publish runs (session-hold.js), the issue has no other work meanwhile
// (issue-work.js), and the owner's stop button (stop_task with taskId publish:<issue>), the end of
// the chat that started it and the close of the server each stop them.
import { startExternalRun } from "./external-runs.js";
import { closeReason, hurryStops } from "./kill-tree.js";
import { registerShutdownStep } from "./shutdown.js";
import { issueLabel } from "../../lib/issue-ref.js";

/** @typedef {import("../../lib/types.js").RunningAgentWire} RunningChip */
/** One running publish. `part`: "part N of M", "" before the review counted its parts.
 * @typedef {{ issue: string, session: string, since: number, part: string, controller: AbortController, ended: Promise<void>, end: () => void }} PublishRun */
/** What a running publish shows of itself (slice 6's refusal names it).
 * @typedef {{ issue: string, session: string, since: number, part: string }} PublishView */
/** The handle the publish holds while it runs: its stop signal, its progress ("part N of M" of the
 * review, or the chain's step by name) and its end. `end` is idempotent and must run in a
 * `finally`, a crash too.
 * @typedef {{ signal: AbortSignal, progress: (n: number, m: number) => void, step: (name: string) => void, end: () => void }} PublishHandle */

/** The task id of a publish's running line: the stop button sends it back in stop_task. */
export const PUBLISH_TASK = "publish:";

/** The running publishes by issue key. @type {Map<string, PublishRun>} */
const runs = new Map();
/** @type {Set<() => void>} */
const listeners = new Set();
let shutdownRegistered = false;

const changed = () => {
  for (const fn of listeners) fn();
};

/** Call `fn` on every start, progress and end (the server re-sends each chat's running list).
 * @param {() => void} fn @returns {() => void} the unsubscribe */
export function onPublishChange(fn) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** @param {PublishRun} r @returns {PublishView} */
const viewOf = (r) => ({ issue: r.issue, session: r.session, since: r.since, part: r.part });

/** The running publish of `issue`, or undefined. @param {string} issue @returns {PublishView | undefined} */
export function publishOf(issue) {
  const r = runs.get(issue);
  return r ? viewOf(r) : undefined;
}

/** Whether the chat with SDK id `session` started a publish that still runs.
 * @param {string | null | undefined} session */
export const sessionPublishing = (session) =>
  !!session && [...runs.values()].some((r) => r.session === session);

/**
 * Start the publish of `issue` for the chat `session` (its SDK id): the handle, or `{ running }`
 * when one already runs for that issue (nothing started). It counts as a running external run
 * until its end. The first start registers the stop of every publish as a shutdown step.
 * @param {string} issue the issue key @param {string} session @param {number} [now]
 * @returns {PublishHandle | { running: PublishView }}
 */
export function startPublish(issue, session, now = Date.now()) {
  const had = runs.get(issue);
  if (had) return { running: viewOf(had) };
  if (!shutdownRegistered) {
    shutdownRegistered = true;
    registerShutdownStep("publish-runs", () => stopAllPublishes());
  }
  const controller = new AbortController();
  const external = startExternalRun("publish");
  /** @type {() => void} */ let settle = () => {};
  /** @type {Promise<void>} */
  const ended = new Promise((resolve) => {
    settle = () => {
      resolve(undefined);
    };
  });
  /** @type {PublishRun} */
  const run = { issue, session, since: now, part: "", controller, ended, end: () => {} };
  run.end = () => {
    if (runs.get(issue) !== run) return;
    runs.delete(issue);
    external();
    settle();
    changed();
  };
  runs.set(issue, run);
  changed();
  /** @param {string} text */
  const show = (text) => {
    if (runs.get(issue) !== run || run.part === text) return;
    run.part = text;
    changed();
  };
  return {
    signal: controller.signal,
    progress: (n, m) => {
      show(`part ${n} of ${m}`);
    },
    step: show,
    end: run.end,
  };
}

/** Stop the publish of `issue` (its signal aborts with `reason`); false when none runs.
 * @param {string} issue @param {unknown} [reason] */
export function stopPublish(issue, reason = new Error("stopped by the owner")) {
  const r = runs.get(issue);
  if (!r) return false;
  r.controller.abort(reason);
  return true;
}

/** Stop every publish the chat `session` started (the chat ends for good); how many.
 * @param {string | null | undefined} session @param {unknown} [reason] */
export function stopPublishesOf(session, reason = new Error("the chat ended")) {
  const mine = [...runs.values()].filter((r) => !!session && r.session === session);
  for (const r of mine) r.controller.abort(reason);
  return mine.length;
}

/** Stop every publish at once (the server closes: SIGKILL after 1 s, closeReason) and wait until
 * each has ended. A publish already stopping (its 5 s wait running) is hurried too (hurryStops): a
 * second abort changes nothing. @param {unknown} [reason] @returns {Promise<void>} */
export async function stopAllPublishes(reason = closeReason("the server closes")) {
  hurryStops();
  const all = [...runs.values()];
  for (const r of all) r.controller.abort(reason);
  await Promise.all(all.map((r) => r.ended));
}

/** The running line of each publish, for every chat's running list: its own non-empty id, the
 * publish's part, a stop (background with a task id). @returns {RunningChip[]} */
export const publishChips = () =>
  [...runs.values()].map((r) => ({
    taskId: `${PUBLISH_TASK}${r.issue}`,
    toolUseId: `${PUBLISH_TASK}${r.issue}`,
    label: "publish",
    desc: `${issueLabel(r.issue)}: ${r.part || "starting"}`,
    started: r.since,
    background: true,
  }));
