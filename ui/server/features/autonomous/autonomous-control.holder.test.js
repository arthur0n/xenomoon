// #156: one check loop per project, on REAL loops (mocked timers, scratch project). The control
// message from one session arms its loop and disarms the others, stop drops all, isArmed follows
// arm/disarm, and an ending holder hands the loop on only while the mode is active.
import { test, after, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// config.js fixes PROJECT_DIR at import time from GAME_DIR: point it at a scratch project first.
const dir = mkdtempSync(path.join(tmpdir(), "auto-holder-"));
mkdirSync(path.join(dir, ".xenomoon"));
process.env.GAME_DIR = dir;
process.env.XENOMOON_DOMAIN ??= "webapp";
const { makeCheckLoop, handleAutonomousControl } = await import("./autonomous-control.js");
const { startAutonomous, stopAutonomous, readAutonomous } = await import("./autonomous-store.js");
const { trackSession, untrackSession, liveSessions } = await import("../../core/registry.js");
const { handOffLoop } = await import("../../core/autonomous-holder.js");

/** @typedef {import("../../core/connection.js").LiveSession} LiveSession */

const MS = 1000;
/** @type {Array<{ disarm: () => void }>} */
let loops = [];

after(() => {
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  mock.timers.enable({ apis: ["setInterval"] });
  stopAutonomous("2026-12-10T00:00:00Z");
});
afterEach(() => {
  mock.timers.reset();
  for (const l of loops) l.disarm();
  loops = [];
  for (const ls of liveSessions()) untrackSession(ls);
});

/** A tracked fake live session with a real loop.
 * @param {number} [seq] */
function session(seq = 0) {
  const l = makeCheckLoop({ push: () => {}, send: () => {}, isBusy: () => false });
  loops.push(l);
  const ls = /** @type {LiveSession} */ (
    /** @type {unknown} */ ({ done: false, activitySeq: seq, session: { autonomousLoop: l } })
  );
  trackSession(ls);
  return { ls, loop: l };
}

/** @param {ReturnType<typeof session>} s @param {object} msg */
function control(s, msg) {
  /** @type {unknown[]} */
  const sent = [];
  const handled = handleAutonomousControl(/** @type {never} */ (msg), {
    send: (o) => sent.push(o),
    push: () => {},
    loop: s.loop,
  });
  return { handled, sent };
}

const START = { type: "autonomous_mode", action: "start", goal: "ship it" };

test("start from session B: B's loop arms, A's and C's disarm, every live flag turns on", () => {
  const a = session();
  const b = session();
  const c = session();
  startAutonomous("old", "2026-12-10T00:00:00Z", MS);
  a.loop.arm();
  assert.equal(a.loop.isArmed(), true, "A held the loop before");
  const { handled } = control(b, START);
  assert.equal(handled, true);
  assert.equal(b.loop.isArmed(), true);
  assert.equal(a.loop.isArmed(), false);
  assert.equal(c.loop.isArmed(), false);
  for (const s of [a, b, c]) assert.equal(s.ls.session.autonomousActive, true);
});

test("a start with no goal arms nothing and changes no flag", () => {
  const a = session();
  const b = session();
  const { handled, sent } = control(b, { type: "autonomous_mode", action: "start" });
  assert.equal(handled, false);
  assert.deepEqual(sent, []);
  assert.equal(a.loop.isArmed(), false);
  assert.equal(b.loop.isArmed(), false);
  assert.equal(a.ls.session.autonomousActive, undefined);
  assert.equal(b.ls.session.autonomousActive, undefined);
  assert.equal(readAutonomous().active, false);
});

test("stop from session B: every loop disarms and every live flag is false, A's too", () => {
  const a = session();
  const b = session();
  control(a, START);
  assert.equal(a.loop.isArmed(), true);
  assert.equal(b.ls.session.autonomousActive, true);
  const { handled } = control(b, { type: "autonomous_mode", action: "stop" });
  assert.equal(handled, true);
  assert.equal(a.loop.isArmed(), false, "the holder was not the acting session");
  assert.equal(b.loop.isArmed(), false);
  assert.equal(a.ls.session.autonomousActive, false);
  assert.equal(b.ls.session.autonomousActive, false);
});

test("isArmed: false before arm, true after, false after disarm", () => {
  startAutonomous("g", "2026-12-10T00:00:00Z", MS);
  const { loop } = session();
  assert.equal(loop.isArmed(), false);
  loop.arm();
  assert.equal(loop.isArmed(), true);
  loop.disarm();
  assert.equal(loop.isArmed(), false);
});

test("isArmed: false when arm is called while the mode is inactive", () => {
  const { loop } = session();
  loop.arm();
  assert.equal(loop.isArmed(), false);
});

test("hand-off with the mode active: the highest activitySeq arms, no third", () => {
  startAutonomous("g", "2026-12-10T00:00:00Z", MS);
  const holder = session(5);
  const high = session(9);
  const low = session(2);
  holder.loop.arm();
  handOffLoop(holder.ls);
  assert.equal(holder.loop.isArmed(), false);
  assert.equal(high.loop.isArmed(), true);
  assert.equal(low.loop.isArmed(), false);
});

test("hand-off with the mode inactive: nothing is armed", () => {
  startAutonomous("g", "2026-12-10T00:00:00Z", MS);
  const holder = session(5);
  const other = session(9);
  holder.loop.arm();
  stopAutonomous("2026-12-10T00:00:01Z"); // the file says off while the timer still runs
  handOffLoop(holder.ls);
  assert.equal(holder.loop.isArmed(), false);
  assert.equal(other.loop.isArmed(), false);
});
