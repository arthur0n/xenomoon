// Autonomous Mode is one state per project, so one check loop drives it (#156): at most one live
// session's loop is armed. The holder is not stored: it is the live session whose loop isArmed().
// Turning the mode on takes the loop, turning it off drops every loop, a session that starts arms
// only when no other session holds it, and an ending holder hands the loop to another session.
// Every live session's autonomousActive (tools run without asking) follows the mode in the same walk.
import { liveSessions } from "./registry.js";

/** @typedef {import("./feature-port.js").CheckLoop} CheckLoop */
/** @typedef {import("./connection.js").LiveSession} LiveSession */

/** Every live session's check loop except `loop` itself. @param {CheckLoop} [loop] @returns {CheckLoop[]} */
function otherLoops(loop) {
  /** @type {CheckLoop[]} */
  const loops = [];
  for (const ls of liveSessions()) {
    const own = ls.session.autonomousLoop;
    if (own && own !== loop) loops.push(own);
  }
  return loops;
}

/** A session that starts: arm its loop (as before, when the mode is active) unless another live
 * session already holds it. @param {CheckLoop} loop @param {boolean} [fireNow] */
export function armUnlessHeld(loop, fireNow = false) {
  if (otherLoops(loop).some((other) => other.isArmed())) return;
  loop.arm(fireNow);
}

/** Every live session's autonomousActive takes the mode's value, as a session started now reads it.
 * @param {boolean} active */
function setActiveFlags(active) {
  for (const ls of liveSessions()) ls.session.autonomousActive = active;
}

/** The mode turned on from this session: it becomes the holder, every other loop disarms, and every
 * live session's flag turns on. A loop no tracked live session owns (its session ended) takes
 * nothing: the holder stays as it is. @param {CheckLoop} loop */
export function takeLoop(loop) {
  if (!liveSessions().some((ls) => !ls.done && ls.session.autonomousLoop === loop)) return;
  for (const other of otherLoops(loop)) other.disarm();
  setActiveFlags(true);
  loop.arm();
}

/** The mode turned off: every session's loop disarms and every live session's flag turns off.
 * @param {CheckLoop} [loop] the acting session's, also when it is not (or no longer) tracked */
export function dropLoops(loop) {
  for (const other of otherLoops(loop)) other.disarm();
  setActiveFlags(false);
  loop?.disarm();
}

/** A session ends (teardown): its loop disarms, and when it held the loop the most recently active
 * other live session (highest activitySeq) arms its own; arm() stays unarmed if the mode is off.
 * @param {LiveSession} ls */
export function handOffLoop(ls) {
  const loop = ls.session.autonomousLoop;
  if (!loop) return;
  const held = loop.isArmed();
  loop.disarm();
  if (!held) return;
  /** @type {LiveSession | undefined} */
  let next;
  for (const other of liveSessions()) {
    if (other === ls || other.done || !other.session.autonomousLoop) continue;
    if (!next || other.activitySeq > next.activitySeq) next = other;
  }
  next?.session.autonomousLoop?.arm();
}
