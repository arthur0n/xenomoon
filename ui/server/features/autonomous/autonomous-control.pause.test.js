// #159: the autonomous check loop sends no check turn while the project is paused, asked at each
// tick; the run stays active and the first tick after "continue" checks as usual. Mocked timers.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// config.js fixes PROJECT_DIR at import time from GAME_DIR: point it at a scratch project first.
const dir = mkdtempSync(path.join(tmpdir(), "auto-pause-"));
mkdirSync(path.join(dir, ".xenomoon"));
process.env.GAME_DIR = dir;
process.env.XENOMOON_DOMAIN ??= "webapp";
const { makeCheckLoop } = await import("./autonomous-control.js");
const { startAutonomous, readAutonomous } = await import("./autonomous-store.js");
const { setPause, clearPause } = await import("../tasks/pause.js");

const MS = 1000;
after(() => {
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  clearPause(dir);
  startAutonomous("ship it", "2026-12-10T00:00:00Z", MS);
});

/** A loop on mocked timers; `pushed` holds the check turns' texts.
 * @param {import("node:test").TestContext} t */
function loop(t) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  /** @type {string[]} */
  const pushed = [];
  /** @type {unknown[]} */
  const sent = [];
  const l = makeCheckLoop({
    push: (m) => pushed.push(JSON.stringify(m.message.content)),
    send: (o) => sent.push(o),
    isBusy: () => false,
  });
  t.after(() => {
    l.disarm();
  });
  return { l, pushed, sent };
}

test("a paused project gets no check turn at a tick, and autonomous.json stays active", (t) => {
  setPause(dir, "2026-12-10T01:00:00Z");
  const { l, pushed, sent } = loop(t);
  l.arm();
  t.mock.timers.tick(MS * 3);
  assert.deepEqual(pushed, []);
  assert.deepEqual(sent, []);
  const state = readAutonomous();
  assert.equal(state.active, true, "the pause does not end the run");
  assert.equal(state.checks, 0, "no check recorded");
});

test("the reconnect re-arm (fireNow) under the pause sends no check turn", (t) => {
  setPause(dir, "2026-12-10T01:00:00Z");
  const { l, pushed } = loop(t);
  l.arm(true);
  assert.deepEqual(pushed, []);
});

test("the pause is asked at the tick: set after arming, the next tick is quiet", (t) => {
  const { l, pushed } = loop(t);
  l.arm();
  t.mock.timers.tick(MS);
  assert.equal(pushed.length, 1);
  assert.match(pushed[0] ?? "", /Autonomous check #1/);
  setPause(dir, "2026-12-10T01:00:00Z");
  t.mock.timers.tick(MS * 2);
  assert.equal(pushed.length, 1);
});

test("after continue the timer's next tick checks as usual, nothing replayed", (t) => {
  setPause(dir, "2026-12-10T01:00:00Z");
  const { l, pushed } = loop(t);
  l.arm();
  t.mock.timers.tick(MS * 2);
  clearPause(dir);
  t.mock.timers.tick(MS);
  assert.equal(pushed.length, 1, "one check, not the skipped ones");
  assert.match(pushed[0] ?? "", /Autonomous check #1/);
});
