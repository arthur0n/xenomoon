// #191: the due Proof delivery (one turn to an idle session, never while busy, again after 30
// minutes, a session started when there is none) and the loop's timer (boot round, every 5
// minutes, unref'd, stopped). Fake sessions, clock and timers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PROOF_RETRY_MS, makeProofDelivery, proofText } from "./outside-landing.proof.js";
import { SWEEP_EVERY_MS, startOutsideLanding } from "./outside-landing.start.js";
import { readCommand } from "../../../lib/consequential.read.js";
import { PROOF_QUIET_MS, PROOF_TRIES, proofStartText, startOn } from "./proof-run.js";
import { move } from "./flow-machine.js";

/** The commands a Proof turn prints: its backticked spans. @param {string} text */
const commandsIn = (text) => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? "");

const SHA = "c".repeat(40);
const OUTSIDE = { repo: "/r/code", ref: "origin/main", sha: SHA };
/** @param {Record<string, unknown>} [flow] */
const due = (flow = {}) => /** @type {import("../../../lib/types.js").Task & { flow: import("../../../lib/types.js").FlowState }} */ (/** @type {unknown} */ ({ id: "t1", kind: "flow", status: "in_progress", flow: { issue: "7", at: "proof", triage: 0, fix: 0, outside: OUTSIDE, ...flow } })); // prettier-ignore

test("#340 the Proof turn: no approved Design is said, with the contract's Proof line; one repo reuses a works proof of its full commit id", () => {
  const text = proofText(due().flow);
  assert.match(text, /#7 has no approved Design: check the work against the Proof line of its contract/); // prettier-ignore
  assert.match(
    text,
    new RegExp(`says works and whose Revision holds the full id ${SHA} is reused`),
  );
  const designed = proofText(due({ design: { lines: {}, slices: [], approvedAt: "x" } }).flow);
  assert.doesNotMatch(designed, /no approved Design/);
  const two = proofText(due({ outside: [OUTSIDE, { ...OUTSIDE, repo: "/r/site" }] }).flow);
  assert.doesNotMatch(two, /is reused/);
});

/** A fake session. @param {boolean} [busy] */
function session(busy = false) {
  /** @type {unknown[]} */
  const got = [];
  return { busy: { value: busy }, done: false, inbox: { push: (/** @type {unknown} */ m) => got.push(m), closed: false }, got }; // prettier-ignore
}

/** A fake session the board names `id`, its SDK id (#327); its page key differs from it.
 * @param {boolean} busy @param {string} id */
const named = (busy, id) => ({ ...session(busy), key: `key-${id}`, id });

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
    recordStart: () => ({ list: [] }),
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

test("#271: the holder of the first due issue is busy: that issue waits, the next one goes to an idle session", () => {
  const a = named(true, "A");
  const b = named(false, "B");
  const d = delivery([a, b]);
  const other = { ...due({ issue: "8" }), id: "t2" };
  d.deliver([due({ session: "A" }), other]);
  assert.equal(a.got.length, 0);
  assert.equal(b.got.length, 1);
  assert.ok(JSON.stringify(b.got[0]).includes("#8"));
  assert.equal(d.started(), 0);
});

test("#271: another session became the holder after the snapshot: the start is refused on the current board, nothing counted or sent; the holder itself, or an unheld issue, starts", () => {
  /** @param {string | undefined} holder the issue's holder on the current board @param {string} first */
  const run = (holder, first) => {
    const current = due(holder ? { session: holder } : {});
    const a = named(false, "A");
    const b = named(false, "B");
    const live = first === "A" ? [a, b] : [b, a];
    const deliver = makeProofDelivery({
      sessions: () => live,
      startSession: () => a,
      now: () => 0,
      paused: () => false,
      log: () => {},
      // The store's check-and-write on the current board (the snapshot below shows no holder).
      recordStart: (_issue, s, now, works, isLive) => {
        const w = startOn(current.flow, s, now, works, isLive);
        if ("error" in w) return w;
        current.flow = w.state;
        return { list: [current] };
      },
    });
    void deliver([due()]);
    return { a, b, tries: current.flow.proofRun?.tries };
  };
  const held = run("B", "A");
  assert.equal(held.a.got.length + held.b.got.length, 0);
  assert.equal(held.tries, undefined);
  const holder = run("B", "B");
  assert.equal(holder.b.got.length, 1);
  assert.equal(holder.tries, 1);
  const free = run(undefined, "A");
  assert.equal(free.a.got.length, 1);
  assert.equal(free.tries, 1);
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

test("#298: a helper deletes the proof folder as its last step, also on an early stop, with --force; never the main session", () => {
  const text = proofText(due().flow);
  assert.match(text, /helper agent \(uat-runner\)/);
  assert.match(text, /deletes the worktree as its very last step, every time it ends, also on an early stop \(BLOCKED\)/); // prettier-ignore
  assert.match(text, /first it saves the evidence outside the folder, then it deletes the whole folder/); // prettier-ignore
  assert.ok(commandsIn(text).includes("git -C <repo> worktree remove --force <folder>"), text);
  assert.match(text, /The main session never deletes a proof folder\. No helper ran: send one to delete it\./); // prettier-ignore
  assert.match(text, /A failed delete is reported; the issue goes on, the owner is not asked\./);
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

// #241: a proof built in the hub. A board of one flow task at Waiting for the proof (no outside
// landing); `writeRun` writes the run on that board, as the store does.

/** @param {Record<string, unknown>} [flow] */
const hubTask = (flow = {}) => due({ at: "waiting-proof", outside: undefined, ...flow });

/** A hub delivery over `board`. @param {import("../../../lib/types.js").Task[]} board
 * @param {ReturnType<typeof session>[]} live @param {{ deployed?: boolean, paused?: boolean }} [o] */
function hubDelivery(board, live, o = {}) {
  const clock = { now: 0 };
  let started = 0;
  let deployReads = 0;
  const deliver = makeProofDelivery({
    sessions: () => live,
    startSession: () => {
      started++;
      const s = named(false, `new${started}`);
      live.push(s);
      return s;
    },
    now: () => clock.now,
    paused: () => !!o.paused,
    log: () => {},
    deployed: async () => (deployReads++, o.deployed ?? true),
    readTasks: () => board,
    writeRun: (issue, fn) => {
      const t = board.find((x) => x.flow?.issue === issue);
      if (!t?.flow) return { error: "none" };
      t.flow = { ...t.flow, proofRun: fn(t.flow.proofRun) };
      return { list: board };
    },
    // The store's check-and-write (recordProofStart) on this board: the same startOn.
    recordStart: (issue, s, now, works, isLive) => {
      const t = board.find((x) => x.flow?.issue === issue);
      if (!t?.flow) return { error: "none" };
      const w = startOn(t.flow, s, now, works, isLive);
      if ("error" in w) return w;
      t.flow = w.state;
      return { list: board };
    },
  });
  return { deliver, clock, started: () => started, deployReads: () => deployReads };
}

/** The proof run of the board's one task. @param {import("../../../lib/types.js").Task[]} board */
const runOf = (board) => board[0]?.flow?.proofRun;

test("hub-built: no start before 5 minutes with no move; then, with no session, one is opened and the start written", async () => {
  const board = [hubTask()];
  /** @type {ReturnType<typeof session>[]} */
  const live = [];
  const d = hubDelivery(board, live);
  await d.deliver(board);
  d.clock.now = PROOF_QUIET_MS - 1;
  await d.deliver(board);
  assert.equal(d.started(), 0);
  d.clock.now = PROOF_QUIET_MS;
  await d.deliver(board);
  assert.equal(d.started(), 1);
  assert.match(JSON.stringify(live[0]?.got), /Start the proof now/);
  assert.deepEqual(runOf(board), { tries: 1, at: new Date(PROOF_QUIET_MS).toISOString(), session: "new1" }); // prettier-ignore
});

test("hub-built: paused, or the deploy not finished, starts nothing", async () => {
  for (const o of [{ paused: true }, { deployed: false }]) {
    const board = [hubTask()];
    const s = session();
    const d = hubDelivery(board, [s], o);
    await d.deliver(board);
    d.clock.now = 2 * PROOF_QUIET_MS;
    await d.deliver(board);
    assert.equal(s.got.length, 0, JSON.stringify(o));
    assert.equal(runOf(board), undefined, JSON.stringify(o));
  }
});

test("hub-built: an open board question on the issue, or naming none, starts nothing; once answered the proof starts (#273)", async () => {
  /** @param {string} issue @param {string | undefined} asks */
  const question = (issue, asks) => /** @type {import("../../../lib/types.js").Task} */ (/** @type {unknown} */ ({ id: "q1", kind: "question", status: "pending", ...(asks === undefined ? {} : { issue: asks }) })); // prettier-ignore
  for (const [issue, asks] of [
    ["7", "7"],
    ["x#1", "x#1"],
    ["7", undefined],
  ]) {
    const q = question(String(issue), asks);
    const board = [hubTask({ issue }), q];
    const s = session();
    const d = hubDelivery(board, [s]);
    await d.deliver(board);
    d.clock.now = 2 * PROOF_QUIET_MS;
    await d.deliver(board);
    assert.equal(s.got.length, 0, `${issue} ${asks}`);
    q.status = "done";
    await d.deliver(board);
    assert.equal(s.got.length, 1, `${issue} ${asks}`);
  }
  // A question about another issue does not hold it.
  const board = [hubTask(), question("7", "8")];
  const s = session();
  const d = hubDelivery(board, [s]);
  await d.deliver(board);
  d.clock.now = 2 * PROOF_QUIET_MS;
  await d.deliver(board);
  assert.equal(s.got.length, 1);
});

test("the proof's start texts allow only the go-live card of proof.md as a question (#273)", () => {
  assert.match(proofText(due().flow), /no question to the owner except the go-live card of plugin\/docs\/flow\/proof\.md/); // prettier-ignore
  for (const at of ["proof", "waiting-proof"])
    assert.match(proofStartText(hubTask({ at, issue: "x#1" }).flow), /x#1[\s\S]*no question to the owner except the go-live card of proof\.md/, at); // prettier-ignore
});

test("hub-built: while the run's session still works there is no second start; once it is gone another session gets it", async () => {
  const board = [hubTask({ at: "proof", proofRun: { tries: 1, at: new Date(0).toISOString(), session: "s1" } })]; // prettier-ignore
  const holder = named(true, "s1");
  const other = named(false, "s2");
  const live = [holder, other];
  const d = hubDelivery(board, live);
  await d.deliver(board);
  d.clock.now = 2 * PROOF_QUIET_MS;
  await d.deliver(board);
  assert.equal(other.got.length, 0);
  live.shift(); // the holder's session is gone: it no longer holds the run
  await d.deliver(board);
  assert.equal(other.got.length, 1);
  assert.equal(runOf(board)?.tries, 2);
  assert.equal(runOf(board)?.session, "s2");
});

test("hub-built: a restart keeps the tries; after 3 starts nothing starts it again and one notice is raised", async () => {
  const board = [hubTask({ proofRun: { tries: 2, at: new Date(0).toISOString(), session: "gone" } })]; // prettier-ignore
  const s = named(false, "s1");
  const d = hubDelivery(board, [s]); // a new delivery: the hub restarted, the board kept the run
  await d.deliver(board);
  d.clock.now = PROOF_QUIET_MS;
  await d.deliver(board);
  assert.equal(s.got.length, 1);
  assert.equal(runOf(board)?.tries, PROOF_TRIES);
  for (const k of [3, 4, 5]) {
    d.clock.now = k * PROOF_QUIET_MS;
    await d.deliver(board);
  }
  assert.equal(s.got.length, 1);
  const notice = runOf(board)?.notice;
  assert.match(notice?.text ?? "", /#7: the proof did not end after 3 starts/);
  // Raised when a 4th start would be due (the 3rd had its 5 quiet minutes), once, not again.
  assert.equal(notice?.at, new Date(4 * PROOF_QUIET_MS).toISOString());
  assert.equal(d.deployReads(), 1);
});

test("the one check-and-write of a start: counted below 3; refused at 3, while another holder works, and off a proof state", () => {
  const f = (/** @type {unknown} */ proofRun, at = "waiting-proof") => /** @type {import("../../../lib/types.js").FlowState} */ ({ issue: "7", at, triage: 0, fix: 0, proofRun }); // prettier-ignore
  const ok = startOn(f({ tries: 2, at: "T" }), "A", "N");
  assert.deepEqual("state" in ok && ok.state.proofRun, { tries: 3, at: "N", session: "A" });
  assert.match(JSON.stringify(startOn(f({ tries: 3, at: "T" }), "A", "N")), /may not start now/);
  const held = startOn(f({ tries: 1, at: "T", session: "B" }), "A", "N", (k) => k === "B");
  assert.match(JSON.stringify(held), /may not start now/);
  assert.match(JSON.stringify(startOn(f(undefined, "review"), "A", "N")), /no longer at a proof state/); // prettier-ignore
});

test("the proof run across moves: kept between Proof and Waiting for the proof; an exit to Fix keeps only the notice; any other exit clears it", () => {
  const notice = { at: "N", text: "said" };
  const run = { tries: 3, at: "T", session: "s1", notice };
  const at = (/** @type {string} */ where, /** @type {unknown} */ proofRun = run) => /** @type {import("../../../lib/types.js").FlowState} */ ({ issue: "7", at: where, triage: 0, fix: 0, prFix: 0, proofRun }); // prettier-ignore
  assert.deepEqual(move(at("waiting-proof"), "proof").state?.proofRun, run);
  assert.deepEqual(move(at("proof"), "waiting-proof").state?.proofRun, run);
  const failed = move(at("proof"), "proof-failed").state;
  assert.deepEqual(failed?.proofRun, { tries: 0, notice });
  const fix = failed && move(failed, "fix").state;
  assert.deepEqual(fix?.proofRun, { tries: 0, notice });
  assert.equal(fix && move(fix, "review").state?.proofRun, undefined);
  assert.equal(move(at("proof"), "design").state?.proofRun, undefined);
  assert.equal(move(at("proof", { tries: 1, at: "T" }), "proof-failed").state?.proofRun, undefined); // prettier-ignore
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
