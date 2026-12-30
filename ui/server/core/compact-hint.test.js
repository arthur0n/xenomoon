// The compact hint (#243): shown once when nothing works in the project, no open issue has work and
// the chat is at least half full; hidden when any work starts. Fake timers and fake sessions; the
// pushed-message case goes through the real inbox counter and the real status-change registry.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { startCompactHint, hintLine } = await import("./compact-hint.js");
const { turnEndNudge, countPushes } = await import("./turn-end.js");
const { onStatusChange, nextActivity, registerLive, dropLive } = await import("./registry.js");
const { runningCount } = await import("./http/status.js");
const { buildSessionHooks } = await import("./connection.js");
const { features, useFeatures } = await import("./feature-port.js");
const { installFeatures } = await import("../start/install-features.js");

installFeatures();

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("./compact-hint.js").HintSession} HintSession */

/** An open flow task of issue 84 at `at`. @param {string} at @returns {Task} */
const flow = (at) => ({
  id: "t1",
  title: `#84 · ${at}`,
  owner: "agent",
  status: "in_progress",
  kind: "flow",
  flow: { issue: "84", at, triage: 0, fix: 0 },
  created: "",
});
/** An open board question about issue 84. @type {Task} */
const question = {
  id: "t2",
  title: "which way?",
  owner: "user",
  status: "pending",
  kind: "question",
  issue: 84,
  created: "",
};

/** A chat with its sent messages. @param {number} [pct] */
function chat(pct) {
  /** @type {{ type?: string, [k: string]: unknown }[]} */
  const sent = [];
  /** @type {HintSession & { sent: typeof sent }} */
  const s = { sent, send: (m) => void sent.push(m), ...(pct !== undefined ? { contextPct: pct } : {}) }; // prettier-ignore
  return s;
}

/** Every message that would compact: none may ever be sent (case 10). @type {unknown[]} */
const allSent = [];

/** The hint over fake inputs; `change()` is a status change, `tick()` runs the pending timer.
 * @param {{ sessions: HintSession[], tasks?: Task[], ok?: boolean }} o */
function rig(o) {
  const st = { running: 0, tasks: o.tasks ?? [], ok: o.ok ?? true };
  /** @type {(() => void) | null} */
  let listener = null;
  /** @type {{ fn: () => void, ms: number, cancelled: boolean }[]} */
  const timers = [];
  const hint = startCompactHint({
    subscribe: (fn) => {
      listener = fn;
      return () => void (listener = null);
    },
    sessions: () => o.sessions,
    running: () => st.running,
    readBoard: () => (st.ok ? { ok: true, tasks: st.tasks } : { ok: false }),
    buildOutside: () => false,
    later: (fn, ms) => {
      const t = { fn, ms, cancelled: false };
      timers.push(t);
      return t;
    },
    cancel: (t) => {
      const timer = /** @type {{ cancelled: boolean }} */ (t);
      timer.cancelled = true;
    },
  });
  const change = () => listener?.();
  const tick = () => {
    for (const t of timers.splice(0)) if (!t.cancelled) t.fn();
  };
  for (const s of o.sessions) allSent.push(s);
  return { st, change, tick, timers, hint };
}

/** @param {{ sent: { type?: string, show?: unknown }[] }} s */
const hints = (s) => s.sent.filter((m) => m.type === "compactHint").map((m) => m.show);
/** @param {{ sent: { type?: string, text?: unknown }[] }} s */
const lines = (s) => s.sent.filter((m) => m.type === "status").map((m) => m.text);

test("quiet project, no open issue, chat 62% full: one line and the hint after the 1.5 s wait", () => {
  const s = chat(62.4);
  const r = rig({ sessions: [s] });
  r.change();
  assert.deepEqual(hints(s), [], "nothing before the wait");
  assert.equal(r.timers[0]?.ms, 1500);
  r.tick();
  assert.deepEqual(lines(s), [
    "All agents stopped with the chat 62% full: a good moment to compact.",
  ]);
  assert.deepEqual(hints(s), [true]);
  assert.equal(s.compactHint?.visible, true);
});

test("not shown under 50%, nor while an agent works; shown once, again only after a reading under 50%", () => {
  const low = chat(49);
  const r1 = rig({ sessions: [low] });
  r1.change();
  r1.tick();
  assert.deepEqual(low.sent, []);

  const s = chat(70);
  const r = rig({ sessions: [s] });
  r.st.running = 1;
  r.change();
  assert.equal(r.timers.length, 0, "no wait while work runs");
  r.st.running = 0;
  r.change();
  r.tick();
  assert.deepEqual(hints(s), [true]);
  // work, then quiet again at the same fill level: no second hint
  r.st.running = 1;
  r.change();
  r.st.running = 0;
  delete s.contextPct; // the result clears it (F1)
  r.change();
  r.tick();
  s.contextPct = 75;
  r.change();
  assert.deepEqual(hints(s), [true, false], "hidden by the work, not shown again");
  assert.equal(lines(s).length, 1);
  // a real reading under 50% re-arms; the next quiet point over 50% shows it again
  r.st.running = 1;
  s.contextPct = 20;
  r.change();
  r.st.running = 0;
  s.contextPct = 55;
  r.change();
  r.tick();
  assert.deepEqual(hints(s), [true, false, true]);
});

test("1. a late fill reading: nothing at the end of the wait, the hint when the reading comes", () => {
  const s = chat();
  const r = rig({ sessions: [s] });
  r.change();
  r.tick();
  assert.deepEqual(s.sent, []);
  s.contextPct = 62;
  r.change();
  assert.deepEqual(hints(s), [true]);
});

test("2. the reminder starts work during the wait: the wait is cancelled, no hint", () => {
  const s = chat(62);
  const r = rig({ sessions: [s] });
  r.change();
  r.st.running = 1; // the reminder's push (its timer runs first)
  r.change();
  r.tick();
  assert.deepEqual(s.sent, []);
});

test("3. a pushed message hides the hint at once (the push is a status change, F2)", async () => {
  const inbox = countPushes({ push: (/** @type {unknown} */ _m) => {} });
  /** @type {{ type?: string, show?: unknown }[]} */
  const sent = [];
  const s = {
    key: "k1",
    id: null,
    send: (/** @type {{ type?: string }} */ m) => void sent.push(m),
    contextPct: 62,
    inbox,
    answeredPushes: 0,
    busy: { value: false },
    runningAgents: 0,
    pending: new Map(),
    lastLine: "",
    activitySeq: 0,
  };
  /** @type {(() => void)[]} */
  const timers = [];
  const hint = startCompactHint({
    subscribe: onStatusChange,
    sessions: () => [s],
    running: () => runningCount([s], 0),
    readBoard: () => ({ ok: true, tasks: [] }),
    buildOutside: () => false,
    later: (fn) => void timers.push(fn),
  });
  try {
    nextActivity(); // a turn's result: nothing runs
    await new Promise((r) => setImmediate(r));
    for (const fn of timers.splice(0)) fn();
    assert.deepEqual(hints({ sent }), [true]);
    inbox.push(/** @type {never} */ ({ type: "user" })); // the owner types, or clicks Compact
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(hints({ sent }), [true, false]);
  } finally {
    hint.stop();
  }
});

test("4. work in another chat stops the hint; when that work ends the waiting chat gets it", () => {
  const waiting = chat(62);
  const other = chat(10);
  const r = rig({ sessions: [waiting, other] });
  r.st.running = 1; // the other chat works
  r.change();
  r.tick();
  assert.deepEqual(waiting.sent, []);
  r.st.running = 0; // its work ends
  r.change();
  r.tick();
  assert.deepEqual(hints(waiting), [true]);
  assert.deepEqual(other.sent, [], "the other chat is under 50%");
});

test("5. an agent ended but its report not read yet: no hint until that chat's result", () => {
  const s = chat(62);
  const r = rig({ sessions: [s] });
  s.reportPending = true;
  r.change();
  r.tick();
  assert.deepEqual(s.sent, []);
  delete s.reportPending; // the result that reads the report
  r.change();
  r.tick();
  assert.deepEqual(hints(s), [true]);
});

test("1, 5 in the stream: an agent's end marks its report pending, the result clears it and the old fill level, the reading sets the new one", async () => {
  /** @type {import("./stream.js").Activity} */
  const activity = { lastLine: "", runningAgents: 0, activitySeq: 0, contextPct: 30 };
  /** @type {(v: { percentage: number, totalTokens: number, maxTokens: number }) => void} */
  let read = () => {};
  /** @type {Record<string, unknown>} */
  const seen = {};
  const runningByTask = new Map();
  const { runWithRetry } = await import("./stream.js");
  await runWithRetry({
    makeQuery: () =>
      /** @type {never} */ ({
        getContextUsage: () => new Promise((r) => (read = r)),
        async *[Symbol.asyncIterator]() {
          yield { type: "system", subtype: "task_started" };
          yield { type: "system", subtype: "task_notification" };
          seen.afterEnd = activity.reportPending;
          yield { type: "result", subtype: "success", is_error: false };
          seen.afterResult = [activity.reportPending, activity.contextPct];
          read({ percentage: 62, totalTokens: 1, maxTokens: 2 });
          await new Promise((r) => setImmediate(r));
          seen.afterReading = activity.contextPct;
        },
      }),
    trackMessage: (m) => {
      if (/** @type {{ subtype?: string }} */ (m).subtype === "task_started")
        runningByTask.set("a", {});
      else runningByTask.delete("a");
    },
    trackDeps: /** @type {never} */ ({ runningByTask, send: () => {} }),
    send: () => {},
    abort: new AbortController(),
    busy: { value: false },
    session: {},
    inbox: { push: () => {} },
    resumeId: null,
    activity,
    paused: () => false,
  });
  assert.deepEqual(seen, { afterEnd: true, afterResult: [undefined, undefined], afterReading: 62 });
});

test("a reading of an earlier result that comes after a later result is dropped: not stored, not sent, no hint, no re-arm", async () => {
  /** @type {import("./stream.js").Activity} */
  const activity = { lastLine: "", runningAgents: 0, activitySeq: 0 };
  /** @type {((v: { percentage: number, totalTokens: number, maxTokens: number }) => void)[]} */
  const reads = [];
  /** @type {{ type?: string, percentage?: unknown }[]} */
  const sent = [];
  /** @type {unknown[]} */
  const seen = [];
  const settle = () => new Promise((r) => setImmediate(r));
  /** @param {number} i @param {number} percentage */
  const read = async (i, percentage) => {
    reads[i]?.({ percentage, totalTokens: 1, maxTokens: 2 });
    await settle();
    seen.push(activity.contextPct);
  };
  const { runWithRetry } = await import("./stream.js");
  await runWithRetry({
    makeQuery: () =>
      /** @type {never} */ ({
        getContextUsage: () => new Promise((r) => void reads.push(r)),
        async *[Symbol.asyncIterator]() {
          yield { type: "result", subtype: "success", is_error: false }; // A: a slow reading
          yield { type: "result", subtype: "success", is_error: false }; // B: the Compact turn
          yield { type: "result", subtype: "success", is_error: false }; // C
          await read(0, 70); // A's pre-compaction 70% lands late: would show the hint
          await read(1, 20); // B's 20% lands late: would re-arm a hint shown for C
          await read(2, 55); // C's own reading
        },
      }),
    trackMessage: () => {},
    trackDeps: /** @type {never} */ ({ runningByTask: new Map(), send: () => {} }),
    send: (m) => void sent.push(/** @type {never} */ (m)),
    abort: new AbortController(),
    busy: { value: false },
    session: {},
    inbox: { push: () => {} },
    resumeId: null,
    activity,
    paused: () => false,
  });
  assert.deepEqual(seen, [undefined, undefined, 55]);
  const meter = sent.filter((m) => m.type === "context").map((m) => m.percentage);
  assert.deepEqual(meter, [55], "only the current result's reading reaches the page");
});

test("6. an unreadable board shows nothing; an issue with work or a 529 retry shows nothing", () => {
  const s = chat(62);
  const r = rig({ sessions: [s], ok: false });
  r.change();
  r.tick();
  assert.deepEqual(s.sent, []);
  const busyIssue = chat(62);
  const r2 = rig({ sessions: [busyIssue], tasks: [flow("build")] });
  r2.change();
  r2.tick();
  assert.deepEqual(busyIssue.sent, []);
  const held = chat(62);
  held.retry = "held";
  const r3 = rig({ sessions: [held] });
  r3.change();
  r3.tick();
  assert.deepEqual(held.sent, []);
});

/** The page snapshot a (re)connect gets (connection.js resync), with stub board readers.
 * @param {import("./compact-hint.js").CompactHint | undefined} compactHint */
function resyncSends(compactHint) {
  const real = features();
  useFeatures({
    ...real,
    tasks: { ...real.tasks, readTasks: () => [] },
    promotions: { ...real.promotions, readPromotions: () => [] },
    autonomous: { ...real.autonomous, readAutonomous: () => /** @type {never} */ ({}) },
  });
  /** @type {{ type?: string, show?: unknown }[]} */
  const sent = [];
  try {
    const ls = /** @type {import("./connection.js").LiveSession} */ (
      /** @type {unknown} */ ({ conn: { socket: null, buffer: [] }, compactHint })
    );
    const { resync } = buildSessionHooks({
      ls,
      send: (m) => void sent.push(m),
      session: /** @type {never} */ ({ policy: "default" }),
      runningByTask: new Map(),
    });
    resync();
  } finally {
    useFeatures(real);
  }
  return hints({ sent });
}

test("7. a reload gets the hint back while it is visible, and not after it was hidden", () => {
  assert.deepEqual(resyncSends({ visible: true, shown: true }), [true]);
  assert.deepEqual(resyncSends({ visible: false, shown: true }), []);
  assert.deepEqual(resyncSends(undefined), []);
});

test("8. the same answer as the reminder: a hint exactly when the reminder would send nothing", () => {
  /** @type {Task[][]} */
  const boards = [
    [],
    [flow("build")],
    [flow("design")],
    [flow("build"), question],
    [{ ...flow("build"), status: "done" }],
  ];
  for (const tasks of boards) {
    const reminder = turnEndNudge({ tasks, pendingCards: 0, runningAgents: 0, ended: "done" });
    const s = chat(62);
    const r = rig({ sessions: [s], tasks });
    r.change();
    r.tick();
    assert.equal(hints(s).length === 1, reminder === null, JSON.stringify(tasks));
  }
});

test("9. the chat line stays after the hint is hidden", () => {
  const s = chat(62);
  const r = rig({ sessions: [s] });
  r.change();
  r.tick();
  r.st.running = 1;
  r.change();
  assert.deepEqual(hints(s), [true, false]);
  assert.deepEqual(lines(s), [hintLine(62)], "the hide sends no line and removes none");
});

test("#327: a chat's own unfinished issue (held by its SDK id, not its page key) is its work: no hint", () => {
  const s = { ...chat(62), key: "key-A", id: "A" };
  registerLive("A", /** @type {never} */ (s));
  try {
    const own = { ...flow("build"), flow: { ...flow("build").flow, session: "A" } };
    const r = rig({ sessions: [s], tasks: [/** @type {Task} */ (own)] });
    r.change();
    r.tick();
    assert.deepEqual(s.sent, []);
  } finally {
    dropLive("A");
  }
});

test("10. nothing sends /compact: only the line and the hint ever go out", () => {
  for (const s of /** @type {{ sent: { type?: string, text?: unknown }[] }[]} */ (allSent)) {
    for (const m of s.sent) {
      assert.ok(m.type === "status" || m.type === "compactHint", JSON.stringify(m));
      assert.ok(!JSON.stringify(m).includes("/compact"), JSON.stringify(m));
    }
  }
  assert.ok(allSent.length > 5);
});
