// Pure tests of the topbar pill rules (Autonomous Mode and Pulse).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  trimGoal,
  autonomousBadge,
  autonomousWindow,
  autonomousStart,
  autonomousStop,
  ago,
  pulseLed,
  pulseToggle,
} from "./pills-view.js";

/** @param {Partial<import("../../../../lib/types.js").Autonomous>} o @returns {import("../../../../lib/types.js").Autonomous} */
const auto = (o) => ({
  active: false,
  goal: "",
  intervalMs: 300000,
  startedAt: null,
  lastCheckAt: null,
  checks: 0,
  status: null,
  report: null,
  ...o,
});

/** @param {Partial<Omit<import("../../../../lib/types.js").Pulse, "seen">>} o @returns {Omit<import("../../../../lib/types.js").Pulse, "seen">} */
const pulse = (o) => ({
  active: true,
  sleeping: false,
  intervalMs: 600000,
  scope: "both",
  startedAt: null,
  lastBeatAt: null,
  nextBeatAt: null,
  beats: 0,
  flatBeats: 0,
  found: 0,
  suppressed: 0,
  lastError: null,
  ...o,
});

const NOW = Date.parse("2026-12-07T12:00:00Z");
/** @param {number} s seconds before NOW */
const before = (s) => new Date(NOW - s * 1000).toISOString();

void test("badge off", () => {
  assert.deepEqual(autonomousBadge(auto({ goal: "x" })), {
    on: false,
    label: "Autonomous: off",
    title: "Autonomous Mode — set a Main Goal the hive self-drives toward",
  });
});

void test("badge on with a long goal trims to 32 with …, title carries goal and checks", () => {
  const goal = "  " + "a".repeat(40) + "  ";
  const b = autonomousBadge(auto({ active: true, goal, checks: 3, status: "running" }));
  assert.equal(b.on, true);
  assert.equal(b.label, `Autonomous: ${"a".repeat(31)}…`);
  assert.equal(trimGoal(auto({ goal: "b".repeat(32) })), "b".repeat(32));
  assert.equal(trimGoal(auto({ goal: "b".repeat(33) })), `${"b".repeat(31)}…`);
  assert.equal(b.title, `Autonomous Mode ON — goal: ${goal}\nchecks: 3\nClick to view / stop`);
});

void test("badge on with an empty goal and a status note", () => {
  const b = autonomousBadge(auto({ active: true, goal: "  ", checks: 1, status: "paused" }));
  assert.equal(b.label, "Autonomous: on");
  assert.equal(b.title, "Autonomous Mode ON — goal:   \nchecks: 1 · paused\nClick to view / stop");
});

void test("window running with 1 and 2 checks", () => {
  const one = autonomousWindow(auto({ active: true, goal: "g", checks: 1, status: "running" }));
  assert.deepEqual(one, {
    stateClass: "auto-state on",
    stateText: "● Running · 1 check",
    goal: "g",
    goalDisabled: true,
    showStop: true,
    startLabel: "Restart",
  });
  const two = autonomousWindow(auto({ active: true, checks: 2, status: "paused" }));
  assert.equal(two.stateText, "● Running · 2 checks · paused");
});

void test("window complete and off", () => {
  const done = autonomousWindow(auto({ status: "complete", goal: "g" }));
  assert.deepEqual(done, {
    stateClass: "auto-state",
    stateText: "✓ Last goal completed.",
    goal: "g",
    goalDisabled: false,
    showStop: false,
    startLabel: "Start",
  });
  assert.equal(autonomousWindow(auto({})).stateText, "○ Off");
});

void test("start refuses an empty goal, trims a padded one; stop message", () => {
  assert.deepEqual(autonomousStart("   "), { error: "Set a goal first." });
  assert.deepEqual(autonomousStart("  ship it \n"), {
    message: { type: "autonomous_mode", action: "start", goal: "ship it" },
  });
  assert.deepEqual(autonomousStop(), { type: "autonomous_mode", action: "stop" });
});

void test("pulse off: classes, label, title, toggle starts", () => {
  const p = pulse({ active: false });
  assert.deepEqual(pulseLed(p, NOW), {
    state: "off",
    className: "auto-pill pulse-pill",
    dotBeating: false,
    label: "Pulse: off",
    title: "Pulse is off — nothing is watching for work that hasn't landed. Click to arm.",
  });
  assert.deepEqual(pulseToggle(p), { type: "pulse_mode", action: "start" });
});

void test("pulse armed: on + beating, tooltip order, next beat from now, toggle stops", () => {
  const p = pulse({ beats: 2, lastBeatAt: before(30), nextBeatAt: before(-60) });
  const led = pulseLed(p, NOW);
  assert.equal(led.state, "armed");
  assert.equal(led.className, "auto-pill pulse-pill on");
  assert.equal(led.dotBeating, true);
  assert.equal(
    led.title,
    "Pulse armed · 2 beat(s)\nlast beat 30s ago\nnothing suppressed\nnext beat 0s from now",
  );
  assert.equal(pulseToggle(p).action, "stop");
});

void test("pulse found: on found + beating, new count and suppressed, no next beat gives —", () => {
  const led = pulseLed(pulse({ found: 2, suppressed: 3, lastBeatAt: before(120) }), NOW);
  assert.equal(led.state, "found");
  assert.equal(led.className, "auto-pill pulse-pill on found");
  assert.equal(led.dotBeating, true);
  assert.equal(
    led.title,
    "Pulse found · 0 beat(s)\nlast beat 2m ago — 2 new\n3 unchanged (suppressed)\nnext beat —",
  );
});

void test("pulse sleeping outranks found: sleeping class only, dot still", () => {
  const led = pulseLed(pulse({ sleeping: true, found: 1 }), NOW);
  assert.equal(led.state, "sleeping");
  assert.equal(led.className, "auto-pill pulse-pill sleeping");
  assert.equal(led.dotBeating, false);
  assert.match(led.title, /\nsleeping after quiet beats — any message wakes it$/);
});

void test("pulse degraded outranks sleeping and found, tooltip leads with the failure", () => {
  const led = pulseLed(pulse({ sleeping: true, found: 1, lastError: "gh down" }), NOW);
  assert.equal(led.state, "degraded");
  assert.equal(led.label, "Pulse: degraded");
  assert.equal(led.className, "auto-pill pulse-pill degraded");
  assert.equal(led.dotBeating, false);
  assert.deepEqual(led.title.split("\n").slice(0, 3), [
    "⚠ DEGRADED — a check could not run: gh down",
    "findings below are INCOMPLETE, not a clean bill of health",
    "Pulse degraded · 0 beat(s)",
  ]);
  assert.equal(
    pulseLed(pulse({ found: 1, lastError: "x" }), NOW).className,
    "auto-pill pulse-pill degraded",
  );
});

void test("ago: null, seconds, minutes, hours, future clamps", () => {
  assert.equal(ago(null, NOW), "never");
  assert.equal(ago(before(89), NOW), "89s ago");
  assert.equal(ago(before(90), NOW), "2m ago");
  assert.equal(ago(before(89 * 60), NOW), "89m ago");
  assert.equal(ago(before(90 * 60), NOW), "2h ago");
  assert.equal(ago(before(-500), NOW), "0s ago");
});
