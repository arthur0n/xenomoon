// #327: Pulse news on an issue goes to the open session that holds it, and waits while that
// session works; other news goes to the session most recently active. Two registered sessions, a
// fake sweep, the real board in a temp project dir; the timer never fires (10 min, unref).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";

const dir = testTempDir("pulse-session-");
mkdirSync(path.join(dir, ".xenomoon"));
process.env.GAME_DIR = dir;
process.env.XENOMOON_DOMAIN ??= "webapp";
const { beatNow, registerSession, unregisterSession } = await import("./pulse-control.js");
/** @typedef {typeof import("./pulse-checks.js").runChecks} RunChecks */

beforeEach(() => {
  const pulse = { active: true, sleeping: false, intervalMs: 600000, scope: "both", seen: {} };
  writeFileSync(path.join(dir, ".xenomoon", "pulse.json"), JSON.stringify(pulse));
  holdBy("A"); // Issue 84 is held by session A.
});

/** A registered session with SDK id `sid`; `pushed` holds its beat texts; `busy.value` is its state.
 * @param {import("node:test").TestContext} t @param {string} sid */
function session(t, sid) {
  /** @type {string[]} */
  const pushed = [];
  const busy = { value: false };
  const start = Date.now();
  while (Date.now() === start); // the next one registered is the more recently active
  const id = registerSession({
    push: (m) => pushed.push(JSON.stringify(m.message.content)),
    send: () => {},
    isBusy: () => busy.value,
    sid: () => sid,
  });
  t.after(() => {
    unregisterSession(id);
  });
  return {
    pushed,
    busy,
    end: () => {
      unregisterSession(id);
    },
  };
}

/** The board with issue 84 held by `sid`. @param {string} sid */
function holdBy(sid) {
  const flow = { id: "f", title: "#84 · Build", owner: "agent", status: "in_progress", kind: "flow", created: "2026-12-30T00:00:00.000Z", flow: { issue: "84", at: "build", triage: 0, fix: 0, session: sid } }; // prettier-ignore
  writeFileSync(path.join(dir, ".xenomoon", "tasks.json"), JSON.stringify([flow]));
}

/** A fake sweep that answers `items`. @param {object[]} items */
const sweep = (items) =>
  /** @type {RunChecks} */ (
    /** @type {unknown} */ (async () => ({ items, error: null, degraded: false }))
  );
const onIssue = {
  id: "issue:84:awaiting-human",
  fp: "a",
  title: "#84 waits on you",
  action: "ask",
};
const loose = { id: "pr:9:idle", fp: "a", title: "PR 9 is idle", action: "note" };

test("news on A's issue goes to A, the rest to the newest session B", async (t) => {
  const a = session(t, "A");
  const b = session(t, "B"); // registered last: the most recently active
  await beatNow({ checks: sweep([onIssue, loose]), paused: () => false });
  assert.equal(a.pushed.length, 1);
  assert.match(a.pushed[0] ?? "", /#84 waits on you/);
  assert.doesNotMatch(a.pushed[0] ?? "", /PR 9/);
  assert.equal(b.pushed.length, 1);
  assert.doesNotMatch(b.pushed[0] ?? "", /#84/);
});

test("A works: the news on its issue waits, and comes on the next beat once A is free", async (t) => {
  const a = session(t, "A");
  session(t, "B");
  a.busy.value = true;
  await beatNow({ checks: sweep([onIssue]), paused: () => false });
  assert.deepEqual(a.pushed, []);
  a.busy.value = false;
  await beatNow({ checks: sweep([]), paused: () => false });
  assert.equal(a.pushed.length, 1);
  assert.match(a.pushed[0] ?? "", /#84 waits on you/);
});

test("no live holder any more and the newest session busy: the news goes to a free session", async (t) => {
  const a = session(t, "A");
  session(t, "B");
  a.busy.value = true;
  await beatNow({ checks: sweep([onIssue]), paused: () => false });
  a.end();
  holdBy("gone"); // no open session holds #84 now
  const c = session(t, "C");
  const d = session(t, "D"); // the most recently active, busy
  d.busy.value = true;
  await beatNow({ checks: sweep([]), paused: () => false });
  assert.deepEqual(d.pushed, []);
  assert.equal(c.pushed.length, 1);
  assert.match(c.pushed[0] ?? "", /#84 waits on you/);
});

test("one item's news changing each sweep while its holder works: only the newest is kept", async (t) => {
  const a = session(t, "A");
  session(t, "B");
  a.busy.value = true;
  await beatNow({ checks: sweep([{ ...onIssue, fp: "1", title: "#84 first" }]), paused: () => false }); // prettier-ignore
  await beatNow({ checks: sweep([{ ...onIssue, fp: "2", title: "#84 second" }]), paused: () => false }); // prettier-ignore
  a.busy.value = false;
  await beatNow({ checks: sweep([]), paused: () => false });
  assert.equal(a.pushed.length, 1);
  assert.match(a.pushed[0] ?? "", /#84 second/);
  assert.doesNotMatch(a.pushed[0] ?? "", /#84 first/);
});

test("A ends while its issue's news waits: the news is kept and goes to the session that holds the issue now", async (t) => {
  const a = session(t, "A");
  const b = session(t, "B");
  a.busy.value = true;
  await beatNow({ checks: sweep([onIssue]), paused: () => false });
  a.end();
  const c = session(t, "C");
  const d = session(t, "D"); // the most recently active, not the holder
  d.busy.value = true;
  holdBy("C");
  await beatNow({ checks: sweep([]), paused: () => false });
  assert.deepEqual(a.pushed, []);
  assert.deepEqual(b.pushed, []);
  assert.deepEqual(d.pushed, []);
  assert.equal(c.pushed.length, 1);
  assert.match(c.pushed[0] ?? "", /#84 waits on you/);
});
