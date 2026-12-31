// A running publish in the server (#345): every running list carries its line, the chat that
// started it holds open, its issue has no other work meanwhile, the stop button (stop_task with
// publish:<issue>) stops it, and the chat's end stops it.
// Static imports HOIST above any statement, so the env must be set via a dynamic import chain —
// config.js resolves a domain at import time and an unbound trunk would throw before the tests run.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
const { startPublish } = await import("./publish-runs.js");
const { emitRunning } = await import("./stream.js");
const { holdReason } = await import("./session-hold.js");
const { issueWithWork } = await import("./issue-work.js");
const { useFeatures } = await import("./feature-port.js");
const { handleClientMessage } = await import("./session-client-messages.js");
const { teardown } = await import("./connection.js");

/** @typedef {import("./connection.js").LiveSession} LiveSession */
/** @typedef {import("../../lib/types.js").Task} Task */

/** @param {string} issue @param {string} session */
const start = (issue, session) => {
  const h = startPublish(issue, session);
  if ("running" in h) throw new Error("expected a start");
  return h;
};

test("every running list carries the publish's line with its part", () => {
  const h = start("7", "s1");
  h.progress(2, 5);
  /** @type {unknown[]} */ const sent = [];
  emitRunning(new Map(), (m) => sent.push(m));
  assert.deepEqual(sent, [
    {
      type: "running",
      agents: [
        {
          taskId: "publish:7",
          toolUseId: "publish:7",
          label: "publish",
          desc: "#7: part 2 of 5",
          started: /** @type {{ agents: { started: number }[] }} */ (sent[0]).agents[0]?.started,
          background: true,
        },
      ],
    },
  ]);
  h.end();
});

test("the chat that started a publish holds open; another chat does not", () => {
  const h = start("7", "s1");
  const quiet = (/** @type {string} */ id) =>
    /** @type {import("./session-hold.js").HoldSession} */ (
      /** @type {unknown} */ ({ id, pending: new Map(), busy: { value: false }, runningAgents: 0 })
    );
  const board = { ok: true, tasks: [] };
  assert.equal(holdReason(quiet("s1"), board), "publish");
  assert.equal(holdReason(quiet("s2"), board), "");
  h.end();
  assert.equal(holdReason(quiet("s1"), board), "");
});

test("an issue whose publish runs has no work meanwhile", () => {
  const tasks = /** @type {unknown} */ ({
    isOpenFlow: () => true,
    flowIssueOf: (/** @type {Task} */ t) => String(t.issue),
    mayStopAt: () => false,
    selfRetryPending: () => false,
    proofStartable: () => undefined,
  });
  useFeatures(/** @type {import("./feature-port.js").Features} */ (/** @type {unknown} */ ({ tasks }))); // prettier-ignore
  const t = /** @type {Task} */ (/** @type {unknown} */ ({ id: "f", issue: 7, flow: { at: "publish" } })); // prettier-ignore
  assert.equal(issueWithWork(t, [t], false), "7");
  const h = start("7", "s1");
  assert.equal(issueWithWork(t, [t], false), undefined);
  h.end();
});

test("the stop button stops the publish of its issue; one not running says so", () => {
  const h = start("7", "s1");
  const send = mock.fn();
  const deps = /** @type {Parameters<typeof handleClientMessage>[1]} */ (
    /** @type {unknown} */ ({ log: () => {}, send, inbox: { push: () => {} }, holder: { pending: new Map(), activitySeq: 0 }, session: { query: { stopTask: mock.fn() } } }) // prettier-ignore
  );
  const stop = (/** @type {string} */ taskId) => {
    handleClientMessage(Buffer.from(JSON.stringify({ type: "stop_task", taskId })), deps);
  };
  stop("publish:7");
  assert.equal(h.signal.aborted, true);
  stop("publish:8");
  const texts = send.mock.calls.map((c) => /** @type {{ text: string }} */ (/** @type {unknown[]} */ (c.arguments)[0]).text); // prettier-ignore
  assert.deepEqual(texts, ["stopping the publish of #7…", "no publish of #8 is running"]);
  h.end();
});

test("the end of the chat stops the publish it started", () => {
  const h = start("7", "s1");
  const ls = /** @type {LiveSession} */ (
    /** @type {unknown} */ ({ id: "s1", conn: { socket: null, buffer: [] }, inbox: { close: () => {} }, pending: new Map(), abort: new AbortController(), session: {}, busy: { value: false }, send: () => {}, log: () => {}, endLog: () => {}, graceTimer: null, done: false, runningAgents: 0, activitySeq: 0 }) // prettier-ignore
  );
  teardown(ls);
  assert.equal(h.signal.aborted, true);
  h.end();
});
