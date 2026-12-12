// The one check loop of a project (#156), on loop doubles: session start arms unless another live
// session holds it, turning the mode on takes it, off drops every loop, an ending holder hands it on.
// Each case reads the doubles' call lists and the flags of the OTHER sessions.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { trackSession, untrackSession, liveSessions } from "./registry.js";
import { armUnlessHeld, takeLoop, dropLoops, handOffLoop } from "./autonomous-holder.js";

/** @typedef {import("./connection.js").LiveSession} LiveSession */

afterEach(() => {
  for (const ls of liveSessions()) untrackSession(ls);
});

/** A loop double: records its calls; isArmed follows arm/disarm.
 * @param {boolean} [armed] */
function loopDouble(armed = false) {
  /** @type {string[]} */
  const calls = [];
  let on = armed;
  return {
    calls,
    arm: (/** @type {boolean | undefined} */ fireNow) => {
      calls.push(fireNow ? "arm:fire" : "arm");
      on = true;
    },
    disarm: () => {
      calls.push("disarm");
      on = false;
    },
    isArmed: () => on,
  };
}

/** A tracked fake live session.
 * @param {{ armed?: boolean, seq?: number, done?: boolean, noLoop?: boolean }} [o] */
function fake({ armed = false, seq = 0, done = false, noLoop = false } = {}) {
  const loop = loopDouble(armed);
  const ls = /** @type {LiveSession} */ (
    /** @type {unknown} */ ({
      done,
      activitySeq: seq,
      session: { autonomousLoop: noLoop ? undefined : loop, autonomousActive: false },
    })
  );
  trackSession(ls);
  return { ls, loop };
}

test("armUnlessHeld: another live session's loop is armed, so the new loop is not armed", () => {
  const holder = fake({ armed: true });
  const fresh = fake();
  armUnlessHeld(fresh.loop, true);
  assert.deepEqual(fresh.loop.calls, []);
  assert.deepEqual(holder.loop.calls, [], "the holder is left as it is");
});

test("armUnlessHeld: no other loop armed, so the new loop arms with the same fireNow argument", () => {
  fake();
  const fresh = fake();
  armUnlessHeld(fresh.loop, true);
  assert.deepEqual(fresh.loop.calls, ["arm:fire"]);
  fresh.loop.disarm();
  const second = fake();
  armUnlessHeld(second.loop);
  assert.deepEqual(second.loop.calls, ["arm"]);
});

test("armUnlessHeld: its own armed loop does not count as held by another", () => {
  const only = fake({ armed: true });
  armUnlessHeld(only.loop);
  assert.deepEqual(only.loop.calls, ["arm"]);
});

test("takeLoop: the taker arms, every other loop disarms, every live session's flag turns on", () => {
  const a = fake({ armed: true });
  const b = fake();
  const c = fake();
  takeLoop(b.loop);
  assert.deepEqual(b.loop.calls, ["arm"]);
  assert.deepEqual(a.loop.calls, ["disarm"]);
  assert.deepEqual(c.loop.calls, ["disarm"]);
  for (const s of [a, b, c]) assert.equal(s.ls.session.autonomousActive, true);
});

test("dropLoops: every loop disarms and every live session's flag is false, the acting one included", () => {
  const a = fake({ armed: true });
  const b = fake();
  a.ls.session.autonomousActive = true;
  b.ls.session.autonomousActive = true;
  dropLoops(b.loop);
  assert.deepEqual(a.loop.calls, ["disarm"]);
  assert.deepEqual(b.loop.calls, ["disarm"]);
  assert.equal(a.ls.session.autonomousActive, false, "a session other than the acting one");
  assert.equal(b.ls.session.autonomousActive, false);
});

test("dropLoops: an acting loop that is not tracked is disarmed too, the tracked ones as well", () => {
  const a = fake({ armed: true });
  a.ls.session.autonomousActive = true;
  const stray = loopDouble(true);
  dropLoops(stray);
  assert.deepEqual(stray.calls, ["disarm"]);
  assert.deepEqual(a.loop.calls, ["disarm"]);
  assert.equal(a.ls.session.autonomousActive, false);
  dropLoops();
  assert.deepEqual(a.loop.calls, ["disarm", "disarm"]);
});

test("handOffLoop: the holder ends, the other live session with the highest activitySeq arms, no third", () => {
  const holder = fake({ armed: true, seq: 5 });
  const low = fake({ seq: 1 });
  const high = fake({ seq: 9 });
  const mid = fake({ seq: 4 });
  handOffLoop(holder.ls);
  assert.deepEqual(holder.loop.calls, ["disarm"]);
  assert.deepEqual(high.loop.calls, ["arm"]);
  assert.deepEqual(low.loop.calls, []);
  assert.deepEqual(mid.loop.calls, []);
});

test("handOffLoop: a session that was not the holder ends, nothing is armed anywhere", () => {
  const holder = fake({ armed: true, seq: 5 });
  const leaver = fake({ seq: 8 });
  const other = fake({ seq: 9 });
  handOffLoop(leaver.ls);
  assert.deepEqual(leaver.loop.calls, ["disarm"]);
  assert.deepEqual(holder.loop.calls, []);
  assert.deepEqual(other.loop.calls, []);
});

test("handOffLoop: no other live session, nothing to arm; a done or loop-less one is skipped", () => {
  const holder = fake({ armed: true });
  handOffLoop(holder.ls);
  assert.deepEqual(holder.loop.calls, ["disarm"]);
  const holder2 = fake({ armed: true, seq: 1 });
  const done = fake({ seq: 50, done: true });
  const bare = fake({ seq: 60, noLoop: true });
  const live = fake({ seq: 2 });
  handOffLoop(holder2.ls);
  assert.deepEqual(done.loop.calls, []);
  assert.deepEqual(live.loop.calls, ["arm"]);
  assert.equal(bare.ls.session.autonomousLoop, undefined);
});

/** The flags of the given sessions, in order. @param {Array<ReturnType<typeof fake>>} all */
const flags = (all) => all.map((s) => s.ls.session.autonomousActive);

test("takeLoop: the loop of a session that ended (done) takes nothing; the holder stays armed, no flag changes", () => {
  const holder = fake({ armed: true });
  const dead = fake({ done: true });
  const other = fake();
  takeLoop(dead.loop);
  assert.deepEqual(dead.loop.calls, [], "the dead loop is not armed");
  assert.deepEqual(holder.loop.calls, [], "the holder is not disarmed");
  assert.equal(holder.loop.isArmed(), true);
  assert.deepEqual(other.loop.calls, []);
  assert.deepEqual(flags([holder, dead, other]), [false, false, false]);
});

test("takeLoop: a loop no tracked session owns takes nothing; the holder stays armed, no flag changes", () => {
  const holder = fake({ armed: true });
  const other = fake();
  const stray = loopDouble();
  takeLoop(stray);
  assert.deepEqual(stray.calls, []);
  assert.deepEqual(holder.loop.calls, []);
  assert.equal(holder.loop.isArmed(), true);
  assert.deepEqual(other.loop.calls, []);
  assert.deepEqual(flags([holder, other]), [false, false]);
});
