// The status `running` count and `paused` (#168): a pushed turn counts from the push to its result
// (F3), a sub-agent counts, a Kimi or Hermes run counts from its start to its end (F5, F6), and the
// pause shows. The push and the result go through the real writers (countPushes, runWithRetry).
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { statusPayload, runningCount } = await import("./status.js");
const { createInbox } = await import("../connection.js");
const { countPushes } = await import("../turn-end.js");
const { runWithRetry } = await import("../stream.js");
const { createTimeline } = await import("../../../lib/chat-timeline.js");
const { startExternalRun, trackExternalRun, externalRunCount } =
  await import("../external-runs.js");

/** @typedef {import("./status.js").StatusSession} StatusSession */
/** @typedef {import("../stream.js").SDKMessage} SDKMessage */

const ENV = { name: "demo", path: "/p/demo", domain: "webapp", port: 3117, pid: 42 };
const NOW = Date.UTC(2026, 11, 13, 12, 0, 0);

/** A session fake with a real counted inbox. @param {{ runningAgents?: number }} [o] */
function fake(o = {}) {
  const inbox = countPushes(createInbox());
  const s = {
    pending: new Map(),
    busy: { value: false },
    lastLine: "",
    runningAgents: o.runningAgents ?? 0,
    activitySeq: 0,
    chat: createTimeline(),
    inbox,
  };
  return { s, status: /** @type {StatusSession} */ (/** @type {unknown} */ (s)) };
}

/** @param {StatusSession[]} sessions @param {{ paused?: boolean, externalRuns?: number }} [live] */
const payload = (sessions, live = {}) =>
  statusPayload(sessions, NOW, ENV, [], { paused: false, externalRuns: 0, ...live });

/** A user turn. @returns {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} */
const turn = () =>
  /** @type {any} */ ({
    type: "user",
    parent_tool_use_id: null,
    message: { role: "user", content: "go" },
  });

/** Stream `messages` through runWithRetry for the session `s`. @param {ReturnType<typeof fake>["s"]} s
 * @param {SDKMessage[]} messages */
async function stream(s, messages) {
  await runWithRetry({
    makeQuery: () => /** @type {any} */ ({ async *[Symbol.asyncIterator]() { yield* messages; } }), // prettier-ignore
    trackMessage: () => {},
    trackDeps: { agentByTool: new Map(), bgSpawns: new Set(), bgBoard: new Map(), runningByTask: new Map(), send: () => {} }, // prettier-ignore
    send: () => {},
    abort: new AbortController(),
    busy: s.busy,
    session: {},
    inbox: s.inbox,
    resumeId: null,
    activity: s,
  });
}

const RESULT = /** @type {SDKMessage} */ (/** @type {unknown} */ ({ type: "result", subtype: "success", is_error: false })); // prettier-ignore

test("a pushed turn counts before any reply, and stops counting at its result", async () => {
  const { s, status } = fake();
  assert.equal(payload([status]).running, 0);
  s.inbox.push(turn());
  assert.equal(s.busy.value, false); // no reply yet: busy alone would miss it
  assert.equal(payload([status]).running, 1);
  s.inbox.push(turn());
  assert.equal(payload([status]).running, 2);
  await stream(s, [RESULT]);
  assert.equal(payload([status]).running, 0);
});

test("a busy turn counts once, and each running sub-agent counts", () => {
  const { s, status } = fake({ runningAgents: 2 });
  s.inbox.push(turn());
  s.busy.value = true;
  assert.equal(payload([status]).running, 3);
});

test("a Kimi run and a Hermes run count while live and stop counting when they end", () => {
  const base = externalRunCount();
  const endKimi = startExternalRun("kimi");
  const endHermes = startExternalRun("hermes");
  assert.equal(externalRunCount(), base + 2);
  assert.equal(payload([], { externalRuns: externalRunCount() }).running, base + 2);
  endKimi();
  endKimi(); // idempotent
  endHermes();
  assert.equal(payload([], { externalRuns: externalRunCount() }).running, base);
});

test("a Kimi or Hermes run that fails stops counting too", async () => {
  const base = externalRunCount();
  /** @type {(e: Error) => void} */
  let fail = () => {};
  const run = trackExternalRun("hermes", new Promise((_r, reject) => { fail = reject; })); // prettier-ignore
  assert.equal(externalRunCount(), base + 1);
  fail(new Error("gateway down"));
  await assert.rejects(run, /gateway down/);
  assert.equal(externalRunCount(), base);
});

for (const kind of /** @type {const} */ (["hermes", "kimi"])) {
  test(`a live ${kind} run makes the project working without a stale activity, idle when it ends`, () => {
    const live = () => ({ externalRuns: externalRunCount() });
    const { s, status } = fake();
    s.lastLine = "done";
    Object.assign(s, { activity: "Bash: npm test" }); // an idle session's old tool line
    assert.equal(payload([], live()).state, "idle");
    const end = startExternalRun(kind);
    assert.equal(payload([], live()).state, "working");
    const p = payload([status], live());
    assert.equal(p.state, "working");
    assert.equal(p.activity, undefined);
    assert.equal(p.sessionList?.[0]?.state, "idle");
    assert.equal(p.sessionList?.[0]?.activity, "Bash: npm test");
    end();
    assert.equal(payload([], live()).state, "idle");
    assert.equal(payload([status], live()).state, "idle");
  });
}

test("a live run does not hide a waiting card or a stuck session", () => {
  const end = startExternalRun("hermes");
  const live = { externalRuns: externalRunCount() };
  const asker = fake();
  asker.s.pending.set(1, { msg: { type: "ask", id: 1, boot: "b", input: { title: "ok?" } } });
  assert.equal(payload([asker.status], live).state, "waiting");
  const stuck = fake();
  stuck.s.busy.value = true;
  Object.assign(stuck.s, { lastMessageAt: NOW - 16 * 60 * 1000 });
  assert.equal(payload([stuck.status], live).state, "stuck");
  end();
});

test("paused shows, and runningCount sums the sessions and the external runs", () => {
  assert.equal(payload([]).paused, false);
  assert.equal(payload([], { paused: true }).paused, true);
  const a = fake({ runningAgents: 1 }).status;
  const b = fake().status;
  assert.equal(runningCount([a, b], 2), 3);
});

test("a 529 retry waiting counts 1, one held under the pause counts 0", () => {
  const { s, status } = fake();
  s.inbox.push(turn());
  Object.assign(s, { answeredPushes: 1 }); // the failed turn is over (runWithRetry)
  Object.assign(s, { retry: "waiting" });
  assert.equal(payload([status]).running, 1);
  Object.assign(s, { retry: "held" });
  assert.equal(payload([status]).running, 0);
});

test("a delivery pushed into a session whose 529 retry is held still counts", () => {
  const { s, status } = fake();
  s.inbox.push(turn());
  Object.assign(s, { answeredPushes: 1, retry: "held" });
  assert.equal(payload([status]).running, 0);
  s.inbox.push(turn()); // a Kimi or Hermes delivery
  assert.equal(payload([status]).running, 1);
});
