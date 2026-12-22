// The status-endpoint activity fields streamQuery keeps current (issue #60), driven through
// runWithRetry with a fake query (an async iterable of hand-built SDK messages) and a
// trackMessage stub — no SDK, no server.
// Static imports HOIST above any statement, so the env must be set via a dynamic import chain.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { runWithRetry, lastTextLine, activityLine } = await import("./stream.js");
const { createTimeline } = await import("../../lib/chat-timeline.js");

/** @typedef {import("./stream.js").SDKMessage} SDKMessage */
/** @typedef {import("./stream.js").TrackDeps} TrackDeps */
/** @typedef {import("./stream.js").Activity} Activity */

/** @param {string[]} texts @param {boolean} [withTool] @returns {SDKMessage} */
function assistant(texts, withTool = false) {
  const content = texts.map((text) => ({ type: "text", text }));
  if (withTool)
    content.push(/** @type {any} */ ({ type: "tool_use", id: "t", name: "x", input: {} }));
  return /** @type {SDKMessage} */ (
    /** @type {unknown} */ ({ type: "assistant", message: { content }, parent_tool_use_id: null })
  );
}
/** @type {SDKMessage} */
const RESULT = /** @type {any} */ ({ type: "result", subtype: "success", is_error: false });
/** @type {SDKMessage} */
const SYSTEM = /** @type {any} */ ({ type: "system", subtype: "task_progress" });

/** Run one fake query to its end. `onTrack(i)` runs inside trackMessage for message i.
 * @param {SDKMessage[]} messages @param {{ activity?: Activity, onTrack?: (i: number, d: TrackDeps) => void }} [opts] */
async function run(messages, { activity, onTrack } = {}) {
  const act = activity ?? {
    lastLine: "",
    runningAgents: 0,
    activitySeq: 0,
  };
  const busy = { value: false };
  /** @type {boolean[]} */
  const busySeen = [];
  /** @type {TrackDeps} */
  const trackDeps = {
    agentByTool: new Map(),
    bgSpawns: new Set(),
    bgBoard: new Map(),
    runningByTask: new Map(),
    send: () => {},
  };
  /** @type {number[]} */
  const seqs = [];
  /** @type {SDKMessage[]} */
  const sent = [];
  /** @type {import("../../lib/types.js").OutMsg[]} */
  const events = [];
  let i = 0;
  await runWithRetry({
    makeQuery: () =>
      /** @type {any} */ ({
        async *[Symbol.asyncIterator]() {
          yield* messages;
        },
      }),
    trackMessage: (_m, d) => onTrack?.(i++, d),
    trackDeps,
    send: (o) => {
      if (o.type === "event") {
        seqs.push(act.activitySeq);
        sent.push(/** @type {SDKMessage} */ (o.message));
        events.push(o);
      }
    },
    abort: new AbortController(),
    busy,
    session: {},
    inbox: { push: () => {} },
    resumeId: null,
    onBusyChange: () => busySeen.push(busy.value),
    activity: act,
  });
  return { act, busy, busySeen, seqs, sent, events };
}

test("a task_notification event names the worker it settles, read before trackMessage drops its chip (#176)", async () => {
  const ended = /** @type {SDKMessage} */ (/** @type {unknown} */ ({ type: "system", subtype: "task_notification", task_id: "k1", status: "completed" })); // prettier-ignore
  const { events } = await run([SYSTEM, ended, ended], {
    onTrack: (i, d) => {
      if (i === 0)
        d.runningByTask.set("k1", { taskId: "k1", toolUseId: "t", label: "researcher", desc: "", started: 0, background: true }); // prettier-ignore
      else d.runningByTask.delete("k1");
    },
  });
  assert.deepEqual(
    events.map((e) => e.agent),
    [undefined, "researcher", undefined],
  );
});

test("runningAgents follows runningByTask.size; activitySeq bumps only when it changes", async () => {
  const chip = { taskId: "", toolUseId: "", label: "", desc: "", started: 0, background: false };
  const { act, seqs } = await run([SYSTEM, SYSTEM, SYSTEM, SYSTEM], {
    onTrack: (i, d) => {
      if (i === 0) d.runningByTask.set("a", chip);
      if (i === 2) d.runningByTask.set("b", chip);
      if (i === 3) d.runningByTask.clear();
    },
  });
  const [s0 = 0, s1 = 0, s2 = 0, s3 = 0] = seqs;
  assert.equal(act.runningAgents, 0);
  assert.ok(s0 > 0, "first change bumps");
  assert.equal(s1, s0, "no change, no bump");
  assert.ok(s2 > s1, "1 -> 2 bumps");
  assert.ok(s3 > s2, "2 -> 0 bumps");
});

test("lastTextLine: last non-empty trimmed line across text items, cut at 200", () => {
  const long = "x".repeat(250);
  assert.equal(
    lastTextLine(assistant(["first\nsecond", `  ${long}  \n\n   `], true)),
    long.slice(0, 200),
  );
  assert.equal(lastTextLine(assistant(["one\n two ", "\n"])), "two");
  assert.equal(lastTextLine(assistant([])), null);
});

test("the 200 cut never leaves half an emoji at the end of lastLine or activity", () => {
  const line = `${"a".repeat(199)}\u{1F600} after`; // the emoji's high half is unit 200
  const msg = assistant([line]);
  assert.equal(lastTextLine(msg), "a".repeat(199));
  assert.equal(activityLine(msg), "a".repeat(199));
});

test("assistant with text sets lastLine; one without text keeps it but bumps activitySeq", async () => {
  const { act, seqs } = await run([assistant(["hello\nworld  "]), assistant([], true)]);
  assert.equal(act.lastLine, "world");
  assert.ok(act.activitySeq > (seqs[1] ?? Infinity), "text-less assistant message still bumps");
});

/** An assistant message from ordered blocks: a string is a text item, an object a tool call.
 * @param {(string | { name: string, input: Record<string, unknown> })[]} blocks @returns {SDKMessage} */
function blocks(blocks) {
  const content = blocks.map((b, i) =>
    typeof b === "string" ? { type: "text", text: b } : { type: "tool_use", id: `t${i}`, ...b },
  );
  return /** @type {SDKMessage} */ (
    /** @type {unknown} */ ({ type: "assistant", message: { content }, parent_tool_use_id: null })
  );
}

test("a tool-only message after prose: activity is the tool line, lastLine stays the prose", async () => {
  const { act } = await run([
    blocks(["Looking at the file."]),
    blocks([{ name: "Edit", input: { file_path: "/abs/path/x.js", old_string: "a" } }]),
  ]);
  assert.equal(act.activity, "Edit /abs/path/x.js");
  assert.equal(act.lastLine, "Looking at the file.");
});

test("later prose replaces the tool line as the activity", async () => {
  const { act } = await run([
    blocks([{ name: "Bash", input: { command: "npm test" } }]),
    blocks(["All green.\n"]),
  ]);
  assert.equal(act.activity, "All green.");
});

test("one message with text and tools ends on its last block, in order", async () => {
  const { act } = await run([
    blocks(["first", { name: "Read", input: { file_path: "/a.js" } }, "then this"]),
  ]);
  assert.equal(act.activity, "then this");
  const { act: act2 } = await run([
    blocks(["prose", { name: "Read", input: { file_path: "/a.js" } }, { name: "Grep", input: {} }]),
  ]);
  assert.equal(act2.activity, "Grep", "a tool without a target is its name alone");
});

test("the activity line is cut to 200 characters, a tool line and a text line alike", async () => {
  const long = "y".repeat(300);
  const { act } = await run([blocks([{ name: "Bash", input: { command: long } }])]);
  assert.equal(act.activity, `Bash ${long}`.slice(0, 200));
  const { act: act2 } = await run([blocks([long])]);
  assert.equal(act2.activity, long.slice(0, 200));
});

test("result bumps activitySeq", async () => {
  const { act, seqs } = await run([SYSTEM, RESULT]);
  assert.ok(act.activitySeq > (seqs[1] ?? Infinity));
});

test("busy still flips true on assistant and false on result, each via onBusyChange", async () => {
  const { busy, busySeen } = await run([assistant(["hi"]), RESULT]);
  assert.deepEqual(busySeen, [true, false]);
  assert.equal(busy.value, false);
});

test("the chat timeline stamps only main-conversation assistant text of what is sent; what is sent is unchanged", async () => {
  const sub = /** @type {SDKMessage} */ (
    /** @type {unknown} */ ({ ...assistant(["sub text"]), parent_tool_use_id: "toolu_1" })
  );
  const toolResult = /** @type {SDKMessage} */ (
    /** @type {unknown} */ ({
      type: "user",
      parent_tool_use_id: null,
      message: { content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] },
    })
  );
  const messages = [
    assistant(["first"]),
    sub,
    assistant([], true),
    toolResult,
    assistant(["second"]),
  ];
  const { sent } = await run(messages);
  // what deliver does with each sent message (connection.js createLogger, #176)
  const timeline = createTimeline({ now: () => 1 });
  for (const m of sent) timeline.stamp({ type: "event", message: m });
  assert.deepEqual(timeline.entries(), [
    { kind: "agent", who: "main", text: "first", at: 1, seq: 1 },
    { kind: "agent", who: "main", text: "second", at: 1, seq: 2 },
  ]);
  assert.equal(sent.length, messages.length);
  for (const [i, m] of sent.entries()) assert.equal(m, messages[i]);
});

test("any message, a system one or a sub-agent's, stamps lastMessageAt with the wall clock (#130)", async () => {
  const sub = /** @type {SDKMessage} */ (
    /** @type {unknown} */ ({ ...assistant(["sub"]), parent_tool_use_id: "toolu_1" })
  );
  for (const messages of [[SYSTEM], [sub]]) {
    const act = {
      lastLine: "",
      runningAgents: 0,
      activitySeq: 0,
      lastMessageAt: 0,
    };
    const before = Date.now();
    await run(messages, { activity: act });
    assert.ok((act.lastMessageAt ?? 0) >= before, "the message reset the clock");
    assert.ok((act.lastMessageAt ?? Infinity) <= Date.now());
  }
});
