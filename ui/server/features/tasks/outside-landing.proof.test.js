// #191: the due Proof delivery (one turn to an idle session, never while busy, again after 30
// minutes, a session started when there is none) and the loop's timer (boot round, every 5
// minutes, unref'd, stopped). Fake sessions, clock and timers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PROOF_RETRY_MS, makeProofDelivery, proofText } from "./outside-landing.proof.js";
import { SWEEP_EVERY_MS, startOutsideLanding } from "./outside-landing.start.js";
import { readCommand } from "../../../lib/consequential.read.js";

/** The commands a Proof turn prints: its backticked spans. @param {string} text */
const commandsIn = (text) => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? "");

const SHA = "c".repeat(40);
const OUTSIDE = { repo: "/r/code", ref: "origin/main", sha: SHA };
/** @param {Record<string, unknown>} [flow] */
const due = (flow = {}) => /** @type {import("../../../lib/types.js").Task & { flow: import("../../../lib/types.js").FlowState }} */ (/** @type {unknown} */ ({ id: "t1", kind: "flow", status: "in_progress", flow: { issue: "7", at: "proof", triage: 0, fix: 0, outside: OUTSIDE, ...flow } })); // prettier-ignore

/** A fake session. @param {boolean} [busy] */
function session(busy = false) {
  /** @type {unknown[]} */
  const got = [];
  return { busy: { value: busy }, done: false, inbox: { push: (/** @type {unknown} */ m) => got.push(m), closed: false }, got }; // prettier-ignore
}

/** @param {ReturnType<typeof session>[]} live */
function delivery(live) {
  const clock = { now: 0 };
  let started = 0;
  const deliver = makeProofDelivery({
    sessions: () => live,
    startSession: () => {
      started++;
      const s = session();
      live.push(s);
      return s;
    },
    now: () => clock.now,
    paused: () => false,
    log: () => {},
  });
  return { deliver, clock, started: () => started };
}

test("a due Proof is sent once to an idle session, naming repo, ref and sha", () => {
  const busy = session(true);
  const idle = session();
  const d = delivery([busy, idle]);
  d.deliver([due()]);
  d.deliver([due()]);
  assert.equal(busy.got.length, 0);
  assert.equal(idle.got.length, 1);
  const text = JSON.stringify(idle.got[0]);
  for (const part of [OUTSIDE.repo, OUTSIDE.ref, SHA, "#7"]) assert.ok(text.includes(part), part);
});

test("never sent while every session is busy; sent once one is idle", () => {
  const s = session(true);
  const d = delivery([s]);
  d.deliver([due()]);
  assert.equal(s.got.length, 0);
  assert.equal(d.started(), 0);
  s.busy.value = false;
  d.deliver([due()]);
  assert.equal(s.got.length, 1);
});

test("sent again only after 30 minutes while still due; not for a flow that left Proof", () => {
  const s = session();
  const d = delivery([s]);
  d.deliver([due()]);
  d.clock.now = PROOF_RETRY_MS - 1;
  d.deliver([due()]);
  assert.equal(s.got.length, 1);
  d.clock.now = PROOF_RETRY_MS;
  d.deliver([due()]);
  assert.equal(s.got.length, 2);
  d.clock.now = 3 * PROOF_RETRY_MS;
  d.deliver([due({ at: "done" }), due({ outside: undefined })]);
  assert.equal(s.got.length, 2);
});

test("with no session at all one is started and gets the Proof turn", () => {
  /** @type {ReturnType<typeof session>[]} */
  const live = [];
  const d = delivery(live);
  d.deliver([due(), due({ issue: "8" })]);
  assert.equal(d.started(), 1);
  assert.equal(live[0]?.got.length, 1);
});

test("the Proof turn names issuekit worktree --at the sha, and every command it prints passes the worktree guard (#215)", () => {
  const text = proofText(due().flow);
  assert.ok(text.includes(`issuekit worktree 7 --at ${SHA}`), text);
  const cmds = commandsIn(text);
  assert.ok(cmds.length >= 2, text);
  for (const c of cmds) assert.equal(readCommand(c).worktreeAdd, false, c);
});

/** The loop over a board read by `readTasks`, with fake timers; `git` answers the sweep's git calls.
 * @param {() => import("../../../lib/types.js").Task[]} readTasks
 * @param {import("./outside-landing.js").AsyncGit} [git] */
function loopOver(readTasks, git) {
  /** @type {Array<{ fn: () => void, ms: number, unrefd: boolean }>} */
  const timers = [];
  let cleared = 0;
  const loop = startOutsideLanding({
    projectDir: "/nowhere",
    readTasks,
    landOutside: () => ({ skipped: "" }),
    broadcast: () => {},
    sessions: () => [],
    startSession: () => session(),
    paused: () => false,
    buildOutside: () => false,
    git,
    log: () => {},
    timers: {
      setInterval: (fn, ms) => {
        const t = { fn, ms, unrefd: false, unref: () => (t.unrefd = true) };
        timers.push(t);
        return t;
      },
      clearInterval: () => cleared++,
    },
  });
  return { loop, timers, cleared: () => cleared };
}

/** Lets the pending promise callbacks run (no real time passes). */
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the loop runs a round at boot and every 5 minutes, unref'd, and stop clears it", async () => {
  let reads = 0;
  const { loop, timers, cleared } = loopOver(() => (reads++, []));
  assert.equal(reads, 1);
  assert.deepEqual([timers.length, timers[0]?.ms, timers[0]?.unrefd], [1, SWEEP_EVERY_MS, true]);
  await settle();
  timers[0]?.fn();
  assert.equal(reads, 2);
  loop.stop();
  assert.equal(cleared(), 1);
});

test("a round still waiting on git when the timer fires is not overlapped: that tick is skipped", async () => {
  let reads = 0;
  /** @type {Array<() => void>} */
  const waiting = [];
  /** @type {import("./outside-landing.js").AsyncGit} */
  const git = () =>
    new Promise((resolve) => {
      waiting.push(() => {
        resolve({ status: 1, out: "" });
      });
    });
  const flow = { issue: "7", at: "ready-not-published", triage: 0, fix: 0 };
  /** @type {import("../../../lib/types.js").Task} */
  const t = { id: "t1", title: "#7", owner: "agent", status: "in_progress", kind: "flow", created: "", flow }; // prettier-ignore
  const { loop, timers } = loopOver(() => (reads++, [t]), git);
  await settle();
  assert.deepEqual([reads, waiting.length], [1, 1]); // the boot round waits on its first git call
  timers[0]?.fn();
  assert.equal(reads, 1);
  while (waiting.length) {
    waiting.shift()?.();
    await settle();
  }
  timers[0]?.fn();
  assert.equal(reads, 2);
  loop.stop();
});

const SITE_SHA = "d".repeat(40);
const TWO = [{ repo: "/r/alpha-app", ref: "main", sha: SHA }, { repo: "/r/alpha-site", ref: "main", sha: SITE_SHA }]; // prettier-ignore

test("two repos (#198): the Proof turn names every repo's commit; the delivery key changes when either sha changes", () => {
  const text = proofText(due({ outside: TWO }).flow);
  for (const o of TWO) {
    assert.ok(text.includes(`commit ${o.sha} on main in ${o.repo}`), o.repo);
    assert.ok(text.includes(`cd '${o.repo}' && issuekit worktree 7 --at ${o.sha}`), o.repo);
  }
  for (const c of commandsIn(text)) assert.equal(readCommand(c).worktreeAdd, false, c);
  const s = session();
  const d = delivery([s]);
  d.deliver([due({ outside: TWO })]);
  const site = { ...TWO[1], sha: "e".repeat(40) };
  d.deliver([due({ outside: [TWO[0], site] })]);
  assert.equal(s.got.length, 2);
  // Only the first repo's sha changes here: a key of the last sha alone would not deliver.
  d.deliver([due({ outside: [{ ...TWO[0], sha: "f".repeat(40) }, site] })]);
  assert.equal(s.got.length, 3);
});
