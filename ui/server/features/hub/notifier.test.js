import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_BODY, KEYS_PER_ROW, SCRIPT, makeNotifier, notificationText } from "./notifier.js";

/** @typedef {import("../../core/http/status.js").StatusPayload} StatusPayload */
/** @typedef {import("./watcher.js").WatchEntry} WatchEntry */
/** @typedef {{ file: string, args: string[], env: NodeJS.ProcessEnv }} Call */

/** @param {Partial<StatusPayload>} over @returns {WatchEntry} */
const stream = (over) => ({
  kind: "stream",
  status: {
    name: "alpha",
    path: "/tmp/alpha",
    domain: "webapp",
    port: 4100,
    pid: 1,
    state: "waiting",
    sessions: 1,
    lastLine: "Allow Bash?",
    at: "2026-12-10T00:00:00.000Z",
    waitingKey: "s1:c1",
    ...over,
  },
});

/** A notifier on darwin with a recording `run`. @param {object} [opts] */
function setup(opts = {}) {
  /** @type {Call[]} */
  const calls = [];
  /** @type {unknown[][]} */
  const logs = [];
  const notifier = makeNotifier({
    platform: "darwin",
    run: async (file, args, { env }) => {
      calls.push({ file, args, env });
      return { status: 0, stdout: "", stderr: "" };
    },
    log: (...a) => void logs.push(a),
    ...opts,
  });
  return { calls, logs, on: notifier.onRowChange };
}

test("a row that starts to wait gives one osascript call with its name and question", async () => {
  const { calls, on } = setup();
  await on("r1", stream({ state: "working", waitingKey: undefined }));
  await on("r1", stream({}));
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.file, "osascript");
  assert.equal(calls[0]?.env.XM_TITLE, "alpha needs you");
  assert.equal(calls[0]?.env.XM_BODY, "Allow Bash?");
});

test("the same waiting status again (same key, other fields changed) does not notify", async () => {
  const { calls, on } = setup();
  await on("r1", stream({}));
  await on("r1", stream({ sessions: 3, activity: "Reading", lastLine: "Allow Bash? (edited)" }));
  assert.equal(calls.length, 1);
});

test("a new waitingKey with the same text notifies again; another row is tracked apart", async () => {
  const { calls, on } = setup();
  await on("r1", stream({}));
  await on("r1", stream({ waitingKey: "s1:c2" }));
  await on("r2", stream({ name: "beta" }));
  assert.deepEqual(
    calls.map((c) => c.env.XM_TITLE),
    ["alpha needs you", "alpha needs you", "beta needs you"],
  );
});

test("a status that is not waiting clears the row, so the same key notifies again", async () => {
  const { calls, on } = setup();
  await on("r1", stream({}));
  await on("r1", stream({ state: "idle", waitingKey: undefined }));
  await on("r1", stream({}));
  assert.equal(calls.length, 2);
});

test("null and no-stream entries clear nothing: a reconnect does not notify twice", async () => {
  const { calls, on } = setup();
  await on("r1", stream({}));
  await on("r1", null);
  await on("r1", { kind: "no-stream" });
  await on("r1", stream({}));
  assert.equal(calls.length, 1);
});

test("without waitingKey (older project server) the text decides: once per distinct text", async () => {
  const { calls, on } = setup();
  await on("r1", stream({ waitingKey: undefined, lastLine: "Q1" }));
  await on("r1", stream({ waitingKey: undefined, lastLine: "Q1", sessions: 2 }));
  await on("r1", stream({ waitingKey: undefined, lastLine: "Q2" }));
  assert.deepEqual(
    calls.map((c) => c.env.XM_BODY),
    ["Q1", "Q2"],
  );
});

test("body: line breaks become one space, cut at 200 code points with …, empty says it waits", () => {
  const text = (/** @type {string} */ lastLine) =>
    notificationText({ name: "alpha", lastLine }).body;
  assert.equal(text("  Pick one:\r\n\n   a or b \n"), "Pick one: a or b");
  assert.equal(text("x".repeat(200)), "x".repeat(200));
  assert.equal(text("x".repeat(201)), `${"x".repeat(200)}…`);
  const emoji = `${"x".repeat(199)}😀😀`;
  assert.equal(text(emoji), `${"x".repeat(199)}😀…`);
  assert.equal(text(" \n\n "), EMPTY_BODY);
  assert.equal(text(""), EMPTY_BODY);
});

test("texts with a leading dash, quotes and $(x) arrive only in env; args are exactly -e SCRIPT", async () => {
  const { calls, on } = setup();
  const name = '-alpha "q" $(x)';
  const lastLine = `-n 'it' "said" \\ $(rm x)`;
  await on("r1", stream({ name, lastLine }));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]?.args, ["-e", SCRIPT]);
  assert.equal(
    SCRIPT,
    'display notification (system attribute "XM_BODY") with title (system attribute "XM_TITLE")',
  );
  assert.equal(calls[0]?.env.XM_TITLE, `${name} needs you`);
  assert.equal(calls[0]?.env.XM_BODY, lastLine);
  assert.equal(calls[0]?.env.PATH, process.env.PATH);
});

test("on another platform, or disabled, run is never called", async () => {
  for (const opts of [{ platform: "linux" }, { platform: "win32" }, { enabled: false }]) {
    const { calls, on } = setup(opts);
    await on("r1", stream({}));
    assert.equal(calls.length, 0, JSON.stringify(opts));
  }
});

test("a run that throws, rejects or exits non-zero never throws out and is logged once", async () => {
  let n = 0;
  const { logs, on } = setup({
    run: async () => {
      n += 1;
      if (n === 1) return { status: 1, stdout: "", stderr: "boom" };
      if (n === 2) throw new Error("spawn osascript ENOENT");
      return Promise.reject(new Error("late"));
    },
  });
  const sync = setup({
    run: () => {
      throw new Error("sync");
    },
  });
  await on("r1", stream({ waitingKey: "k1" }));
  await on("r1", stream({ waitingKey: "k2" }));
  await on("r1", stream({ waitingKey: "k3" }));
  await sync.on("r1", stream({}));
  assert.equal(n, 3);
  assert.equal(logs.length, 1);
  assert.equal(logs[0]?.[1], "osascript exit 1");
  assert.equal(sync.logs.length, 1);
  assert.equal(sync.logs[0]?.[1], "spawn error");
});

test("a card shown again while the row stays waiting (A, B, A) notifies once per card", async () => {
  const { calls, on } = setup();
  for (const k of ["A", "B", "A"]) await on("r1", stream({ waitingKey: k }));
  assert.equal(calls.length, 2);
  const text = setup();
  for (const l of ["Q1", "Q2", "Q1"])
    await text.on("r1", stream({ waitingKey: undefined, lastLine: l }));
  assert.equal(text.calls.length, 2);
});

test("A, not waiting, A notifies twice: leaving the wait clears the row's memory", async () => {
  const { calls, on } = setup();
  await on("r1", stream({ waitingKey: "A" }));
  await on("r1", stream({ state: "working", waitingKey: undefined }));
  await on("r1", stream({ waitingKey: "A" }));
  assert.equal(calls.length, 2);
});

test("the memory is bounded: after KEYS_PER_ROW more keys the first one notifies again", async () => {
  const { calls, on } = setup();
  const keys = Array.from({ length: KEYS_PER_ROW + 1 }, (_, i) => `k${i}`);
  for (const k of keys) await on("r1", stream({ waitingKey: k }));
  await on("r1", stream({ waitingKey: "k1" }));
  assert.equal(calls.length, KEYS_PER_ROW + 1);
  await on("r1", stream({ waitingKey: "k0" }));
  assert.equal(calls.length, KEYS_PER_ROW + 2);
});

test("a failed run logs no title, body, stderr or error message", async () => {
  const title = "alpha needs you";
  const body = "secret question";
  for (const run of [
    async () => Promise.reject(new Error(`${title} ${body}`)),
    async () => ({ status: 2, stdout: "", stderr: `${title} ${body}` }),
  ]) {
    const { logs, on } = setup({ run });
    await on("r1", stream({ lastLine: body }));
    assert.equal(logs.length, 1);
    const logged = logs[0]?.map(String).join(" ") ?? "";
    assert.doesNotMatch(logged, /alpha|secret/);
    assert.match(
      logged,
      /^\[hub\] notification failed \(logged once\): (osascript exit 2|spawn error)$/,
    );
  }
});

test("a row pointed at another project notifies its same text again; the same project does not", async () => {
  for (const [next, expected] of /** @type {const} */ ([
    ["/ws/beta", 2],
    ["/ws/alpha", 1],
  ])) {
    const { calls, on } = setup();
    await on("r1", stream({ path: "/ws/alpha", waitingKey: undefined, lastLine: "T" }));
    await on("r1", null);
    await on("r1", stream({ path: next, waitingKey: undefined, lastLine: "T" }));
    assert.equal(calls.length, expected, next);
  }
});
