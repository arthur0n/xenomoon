// codex-rollout (#233): the reason of a failed Codex run, read from a sample run log in a temp
// folder. No test reads the real Codex folder: every call names its own `home`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { failureReason, reasonLine, NO_REASON } from "./codex-rollout.js";

const THREAD = "01a28c5c-823d-72d0-9c1a-1ff43da9c69f";
const LIMIT = "You've hit your usage limit. Upgrade to Pro or try again at Dec 19th, 2026 4:12 AM.";

/** @param {unknown} payload @returns {string} one log line, as an event_msg */
const event = (payload) => JSON.stringify({ timestamp: "t", type: "event_msg", payload });
/** @param {string} message */
const end = (message) => event({ type: "task_complete", error: { message } });

/** A Codex folder with one run log for THREAD. @param {string[]} lines @returns {string} home */
function homeWith(lines) {
  const home = mkdtempSync(path.join(tmpdir(), "xeno-codex-home-"));
  const day = path.join(home, "sessions", "2026", "12", "18");
  mkdirSync(day, { recursive: true });
  writeFileSync(path.join(day, `rollout-2026-12-18T23-33-22-${THREAD}.jsonl`), lines.join("\n"));
  return home;
}

/** A clock that moves only when the injected sleep is called. */
function fakeTime() {
  let t = 0;
  /** @type {number[]} */
  const slept = [];
  return {
    now: () => t,
    sleep: async (/** @type {number} */ ms) => {
      slept.push(ms);
      t += ms;
    },
    slept,
  };
}

test("a usage limit with its retry time is the reason, from the last end event", async () => {
  const home = homeWith([
    event({ type: "task_started" }),
    end("an earlier turn failed"),
    "",
    end(LIMIT),
  ]);
  assert.equal(await failureReason(THREAD, { home, ...fakeTime() }), LIMIT);
  assert.equal(reasonLine(LIMIT), `reason: ${JSON.stringify(LIMIT)}`);
});

test("no log: no reason, after the 2 second wait on the injected clock", async () => {
  const home = mkdtempSync(path.join(tmpdir(), "xeno-codex-home-"));
  const time = fakeTime();
  assert.equal(await failureReason(THREAD, { home, ...time }), "");
  assert.equal(
    time.slept.reduce((a, b) => a + b, 0),
    2000,
  );
  assert.equal(reasonLine(""), `reason: ${NO_REASON}`);
});

test("a thread id that is not a UUID reads nothing", async () => {
  const home = homeWith([end(LIMIT)]);
  const time = fakeTime();
  for (const bad of ["th_run", "../../etc", `${THREAD}x`, "", undefined]) {
    assert.equal(await failureReason(bad, { home, ...time }), "");
  }
  assert.deepEqual(time.slept, [], "no read was even retried");
});

test("a broken line in the log is skipped", async () => {
  const home = homeWith([end(LIMIT), '{"type":"event_msg","payload":{', "not json"]);
  assert.equal(await failureReason(THREAD, { home, ...fakeTime() }), LIMIT);
});

test("a long text with a secret: the secret is removed and it is cut to 300 characters", async () => {
  const home = homeWith([end(`bad request api_key=sk-abc123 ${"x ".repeat(400)}\nsecond line`)]);
  const said = await failureReason(THREAD, { home, ...fakeTime() });
  assert.ok(said.startsWith("bad request api_key=[redacted] x x"), said);
  assert.ok(!said.includes("sk-abc123"));
  assert.ok(!said.includes("second line"), "one line only");
  assert.equal(said.length, 300);
});

test("a resumed thread with two logs: the newest log by its name's time gives the reason", async () => {
  const home = homeWith([event({ type: "task_complete" })]); // the older, 2026-12-18: no error
  const day = path.join(home, "sessions", "2026", "12", "19");
  mkdirSync(day, { recursive: true });
  writeFileSync(path.join(day, `rollout-2026-12-19T08-00-00-${THREAD}.jsonl`), end(LIMIT));
  assert.equal(await failureReason(THREAD, { home, ...fakeTime() }), LIMIT);
});

test("the end event written after the first read is found on the next read", async () => {
  const home = homeWith([event({ type: "task_started" })]);
  const file = path.join(home, "sessions", "2026", "12", "18", `rollout-2026-12-18T23-33-22-${THREAD}.jsonl`); // prettier-ignore
  const time = fakeTime();
  const sleep = async (/** @type {number} */ ms) => {
    await time.sleep(ms);
    writeFileSync(file, [event({ type: "task_started" }), end(LIMIT)].join("\n"));
  };
  assert.equal(await failureReason(THREAD, { home, now: time.now, sleep }), LIMIT);
  assert.equal(time.slept.length, 1, "read twice");
});
