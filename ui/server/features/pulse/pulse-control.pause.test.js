// #159: Pulse injects no beat while the project is paused, asked before the sweep and again at
// delivery; a skipped beat is not kept. The sweep is a fake; the timer never fires (10 min, unref).
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// config.js fixes PROJECT_DIR at import time from GAME_DIR: point it at a scratch project first.
const dir = mkdtempSync(path.join(tmpdir(), "pulse-pause-"));
mkdirSync(path.join(dir, ".xenomoon"));
process.env.GAME_DIR = dir;
process.env.XENOMOON_DOMAIN ??= "webapp";
const { beatNow, registerSession, unregisterSession } = await import("./pulse-control.js");
const { setPause, clearPause } = await import("../tasks/pause.js");
/** @typedef {typeof import("./pulse-checks.js").runChecks} RunChecks */

after(() => {
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  clearPause(dir);
  const pulse = { active: true, sleeping: false, intervalMs: 600000, scope: "both", seen: {} };
  writeFileSync(path.join(dir, ".xenomoon", "pulse.json"), JSON.stringify(pulse));
});

/** A registered session; `pushed` holds the beat turns' texts.
 * @param {import("node:test").TestContext} t */
function session(t) {
  /** @type {string[]} */
  const pushed = [];
  const id = registerSession({
    push: (m) => pushed.push(JSON.stringify(m.message.content)),
    send: () => {},
    isBusy: () => false,
  });
  t.after(() => {
    unregisterSession(id);
  });
  return pushed;
}

const item = { id: "pr:1", fp: "a", title: "PR 1 is red", action: "fix it" };
/** A fake sweep that counts its calls and runs `during` before it answers. */
function sweep(during = () => {}) {
  const calls = { n: 0 };
  /** @param {string} _scope */
  const checks = async (_scope) => {
    calls.n++;
    during();
    return { items: [item], error: null, degraded: false };
  };
  return { calls, checks: /** @type {RunChecks} */ (/** @type {unknown} */ (checks)) };
}

test("a beat under the pause injects nothing and runs no sweep", async (t) => {
  const pushed = session(t);
  setPause(dir, "2026-12-10T01:00:00Z");
  const s = sweep();
  await beatNow({ checks: s.checks });
  assert.deepEqual(pushed, []);
  assert.equal(s.calls.n, 0);
});

test("a pause set during the sweep is asked again at delivery: no beat injected", async (t) => {
  const pushed = session(t);
  const s = sweep(() => setPause(dir, "2026-12-10T01:00:00Z"));
  await beatNow({ checks: s.checks });
  assert.equal(s.calls.n, 1);
  assert.deepEqual(pushed, []);
});

test("not paused, the same beat is injected (control)", async (t) => {
  const pushed = session(t);
  await beatNow({ checks: sweep().checks });
  assert.equal(pushed.length, 1);
  assert.match(pushed[0] ?? "", /pulse · beat 1/);
});

test("after continue the next beat delivers as usual; the skipped one is not replayed", async (t) => {
  const pushed = session(t);
  setPause(dir, "2026-12-10T01:00:00Z");
  await beatNow({ checks: sweep().checks });
  clearPause(dir);
  await beatNow({ checks: sweep().checks });
  assert.equal(pushed.length, 1);
  assert.match(
    pushed[0] ?? "",
    /pulse · beat 1/,
    "the first beat counted is the one after continue",
  );
});
