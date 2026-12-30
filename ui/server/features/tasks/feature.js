// What the tasks feature offers core (#154): references only, every function stays in its module.
import {
  readTasks,
  readTasksChecked,
  applyOp,
  applyTaskOp,
  pruneDoneTasks,
  addBackgroundTask,
  findOpenQuestion,
  closeOpenByAgent,
  closeStragglerTasks,
} from "./tasks-store.js";
import { moveSession, forgetUnknownSessions, dropChat } from "./tasks-store.chats.js";
import { readPause, isPaused, pauseRefusal } from "./pause.js";
import { readNote, continueTurn, readContinueTurns } from "./continue-note.js";
import { markNotesSeen, releaseNotes } from "./release-notes.js";
import { isOpenFlow, flowIssueOf, mayStopAt } from "./flow-task.js";
import { blockedIssues } from "./flow-task.blocked.js";
import { selfRetryPending } from "./flow-blocked.js";
import { proofNudge, proofStartable } from "./proof-run.js";
import { recordProofStart } from "./tasks-store.proof-run.js";
import { restoreOtherWaitsOnBoard } from "./tasks-store.wait.restore.js";
import { fileWeekly } from "./weekly-card.run.js";

/** @type {import("../../core/feature-port.js").TasksFeature} */
export const tasksFeature = {
  readTasks,
  readTasksChecked,
  applyOp,
  applyTaskOp,
  pruneDoneTasks,
  addBackgroundTask,
  findOpenQuestion,
  closeOpenByAgent,
  closeStragglerTasks,
  moveSession,
  forgetUnknownSessions,
  dropChat,
  readPause,
  isPaused,
  pauseRefusal,
  readContinueNote: readNote,
  continueTurn,
  releaseNotes,
  markNotesSeen,
  readContinueTurns,
  mayStopAt,
  isOpenFlow,
  flowIssueOf,
  blockedIssues,
  selfRetryPending,
  proofStartable,
  proofNudge,
  recordProofStart,
  restoreOtherWaits: restoreOtherWaitsOnBoard,
  fileWeekly: (card, broadcast) => fileWeekly(card, broadcast),
};
