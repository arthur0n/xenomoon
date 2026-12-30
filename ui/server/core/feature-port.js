// What core needs from each feature, as types, and the one object it was handed (#154).
// Core never imports a feature: `installFeatures()` (ui/server/start/install-features.js) hands
// the six `feature.js` objects over through `useFeatures`, and core reads them with `features()`.
// Each member is typed from the feature function core calls; optional test-only dependency
// parameters core never passes are left out.

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("../../lib/types.js").Promotion} Promotion */
/** @typedef {import("../../lib/types.js").Pulse} Pulse */
/** @typedef {import("../../lib/types.js").Autonomous} Autonomous */
/** @typedef {import("../../lib/types.js").HistoryItem} HistoryItem */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */

/** A board mutation as the board ops take it (features/tasks/tasks-store.js applyTaskOp).
 * @typedef {{ op: string, title?: string, owner?: string, note?: string, status?: string, id?: string, _by?: string, persistent?: boolean, answer?: string, typed?: boolean, issue?: string | number, to?: string, waitsFor?: string | number, confirmed?: boolean, slice?: number, red?: boolean, tag?: unknown, tasks?: Array<{ title?: string, owner?: string, note?: string }> }} TaskOp */
/** A board read that tells unreadable apart from empty (features/tasks/tasks-store.js readTasksChecked).
 * @typedef {{ ok: true, tasks: Task[] } | { ok: false }} BoardRead */
/** Who asked for a board mutation: `by: "owner"` only from the browser board handler; `session`:
 * the SDK id of the live session that caused it (#156; the id since #327).
 * @typedef {{ by?: "owner", session?: string }} OpOrigin */

/**
 * @typedef {object} TasksFeature
 * @property {() => Task[]} readTasks
 * @property {() => BoardRead} readTasksChecked the board, or `{ ok: false }` when it is there but unreadable (#192)
 * @property {(op: TaskOp, now: string, origin?: OpOrigin) => Task[]} applyOp
 * @property {(op: TaskOp, now: string, origin?: OpOrigin) => { list: Task[], error?: string, info?: string, accept?: { issue: string, card: string, head: string, counts: import("../../lib/merge-decision.js").ReviewCounts, why?: string }, removal?: { outcome: "removed" | "kept" | "stale", card?: string }, weekly?: string }} applyTaskOp `removal`: what the owner's answer on a removal card did (#296); `weekly`: the weekly card whose ticked findings are to be filed (#326)
 * @property {(card: string, broadcast: (obj: { type: "tasks", tasks: Task[] }) => void) => Promise<void>} fileWeekly file the ticked findings of weekly card `card` (#326), the board sent with `broadcast` after each change
 * @property {(session?: string) => Task[] | null} pruneDoneTasks with `session` (#327): only the done tasks in its reach
 * @property {(title: string, note: string | undefined, now: string, session?: string) => { list: Task[], id: string }} addBackgroundTask
 * @property {(title: string) => Task | undefined} findOpenQuestion
 * @property {(agent: string | undefined, agentId?: string) => Task[] | null} closeOpenByAgent with `agentId` (a helper's SDK task_id, #270): its tasks by that id only; null = none closed, nothing written
 * @property {(running: Set<string>, anyBackgroundLive?: boolean, session?: string) => Task[] | null} closeStragglerTasks
 * @property {(from: string, to: string) => Task[] | null} moveSession a resumed chat's new SDK id (#327): its board marks move to it; null = none
 * @property {(known: ((id: string) => boolean) | null) => Task[] | null} forgetUnknownSessions the server start (#327): marks of a session with no chat become shared; null (#339): no chat folder read, nothing removed
 * @property {(id: string) => Task[] | null} dropChat a deleted chat (#327): its tasks and goal go, the rest of it becomes shared
 * @property {(projectDir: string) => { since: string, by: string } | null} readPause
 * @property {(projectDir: string) => boolean} isPaused
 * @property {(what: string, since: string) => string} pauseRefusal
 * @property {(projectDir: string) => { id: string, at: string } | null} readContinueNote the owner's continue note (#168)
 * @property {(projectDir: string, id: string, extra?: string | null) => SDKUserMessage} continueTurn the continue turn of note `id`, `extra` after its text
 * @property {(projectDir: string, frameworkDir?: string) => string | null} releaseNotes the framework's commit titles the project has not seen (#183)
 * @property {(projectDir: string, frameworkDir?: string) => void} markNotesSeen save the framework's HEAD as seen, once a turn with the notes is sent
 * @property {<T>(inbox: AsyncIterable<T>) => AsyncGenerator<T>} readContinueTurns a session inbox's read side: drops dropped continue turns, a read one removes its note
 * @property {(step: string, buildOutside: boolean | undefined) => boolean} mayStopAt the one stop rule: op next's May stop and the end-of-turn reminder (#231)
 * @property {(t: Task | undefined) => boolean} isOpenFlow
 * @property {(t: Task) => string | undefined} flowIssueOf
 * @property {(list: Task[]) => string[]} blockedIssues
 * @property {(record: import("../../lib/types.js").BlockedRecord | null | undefined) => boolean} selfRetryPending a self-retry push refusal under its try limit: the agent's work (#177)
 * @property {(t: Task, works?: (key: string) => boolean) => boolean | undefined} proofStartable the proof run read first (#241): undefined off a proof state, false after 3 starts or while its session works
 * @property {(t: Task) => string | undefined} proofNudge the reminder's words that start a hub-built proof (#241), undefined for any other task
 * @property {(issue: string, session: string | undefined, now: string, works?: (key: string) => boolean) => { error: string } | { list: Task[] }} recordProofStart one start of the proof checked and written on the run in one write (#241); `error`: refused, nothing may be sent
 * @property {(over: (session: string | undefined) => boolean, now?: string) => string[]} restoreOtherWaits the wait card opened again for each wait answered by Other whose words went to a session whose turn is `over` (#288; features/tasks/tasks-store.wait.restore.js); the ids of the cards opened
 */

/**
 * @typedef {object} PromotionsFeature
 * @property {() => Promotion[]} readPromotions
 * @property {(id: string, decision: "approved" | "rejected", now: string) => Promotion[]} decide
 * @property {(entry: Promotion, projectDir: string, opts?: { force?: boolean }) => { ok: boolean, msg: string, items: Promotion[], pr?: string }} runApproved
 */

/** A live session as Pulse delivers to it (features/pulse/pulse-control.js registerSession); `sid`
 * its SDK id, so news on an issue it holds goes to it (#327).
 * @typedef {{ push: (m: SDKUserMessage) => void, send: (o: OutMsg) => void, isBusy: () => boolean, sid?: () => string | null | undefined }} PulseTarget */

/**
 * @typedef {object} PulseFeature
 * @property {(now: string, intervalMs?: number) => Pulse} armPulse
 * @property {(now: string) => Pulse} disarmPulse
 * @property {() => Promise<void>} beatNow
 * @property {() => void} publish
 * @property {(id: number) => void} noteHumanActivity
 * @property {(s: PulseTarget) => number} registerSession
 * @property {(id: number) => void} unregisterSession
 */

/** The check loop of one session (features/autonomous/autonomous-control.js makeCheckLoop).
 * @typedef {{ arm: (fireNow?: boolean) => void, disarm: () => void, isArmed: () => boolean }} CheckLoop */

/**
 * @typedef {object} AutonomousFeature
 * @property {() => Autonomous} readAutonomous
 * @property {(deps: { push: (m: SDKUserMessage) => void, send: (obj: OutMsg) => void, isBusy: () => boolean, paused?: () => boolean }) => CheckLoop} makeCheckLoop
 * @property {(msg: { type: string, action?: string, goal?: string }, deps: { send: (obj: OutMsg) => void, push: (m: SDKUserMessage) => void, loop: CheckLoop }) => boolean} handleAutonomousControl
 */

/**
 * @typedef {object} SkillsFeature
 * @property {() => string[]} resolveSessionSkills
 */

/**
 * @typedef {object} TranscriptsFeature
 * @property {(id: string, since?: number | null) => HistoryItem[]} sessionHistory
 */

/**
 * @typedef {{ tasks: TasksFeature, promotions: PromotionsFeature, pulse: PulseFeature, autonomous: AutonomousFeature, skills: SkillsFeature, transcripts: TranscriptsFeature }} Features
 */

/** @type {Features | null} */
let handed = null;

/** Hand the features to core; a later call replaces the earlier one. @param {Features} x */
export function useFeatures(x) {
  handed = x;
}

/** The features handed to core. Throws when nothing was handed over yet. @returns {Features} */
export function features() {
  if (!handed) {
    throw new Error(
      "No features were handed to core: call installFeatures() from " +
        "ui/server/start/install-features.js before core code uses a feature.",
    );
  }
  return handed;
}
