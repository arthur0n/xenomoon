// Pure-function checks for the page reducer (ui/app/src/core/reducer.js) — run with bare node:
//   node ui/reducer.check.js
// reduce() is DOM-free and pure, so it is exercised directly. These assert the fold behavior AND
// the identity-diff invariant the store's selectors depend on. Runs in `npm test` (so in
// `npm run validate`).
import assert from "node:assert/strict";
import { absorbByText, reduce as fold } from "./app/src/core/reducer.js";
import { initialState } from "./app/src/core/state.js";
import { chatItem } from "./lib/chat-items.js";
import { createTimeline } from "./lib/chat-timeline.js";

/** @typedef {import("./lib/types.js").ServerMsg} ServerMsg */
/** @typedef {import("./app/src/core/state.js").State} State */

/** One session's stamp (#176): every message a check feeds reaches the page as the server's
 * deliver sends it, with its chat entries. */
const { stamp } = createTimeline();
/** @param {State} s @param {ServerMsg} m @returns {State} */
const reduce = (s, m) => fold(s, stamp(m));
/** @typedef {import("./lib/types.js").ContentBlock} ContentBlock */

let passed = 0;
/** @param {string} name @param {() => void} fn */
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

/** @param {ContentBlock[]} content @param {string} [subagent] @returns {ServerMsg} */
const assistant = (content, subagent) => ({
  type: "event",
  message: { type: "assistant", subagent_type: subagent, message: { content } },
});

/** @param {string} toolUseId @returns {ServerMsg} */
const toolResult = (toolUseId) => ({
  type: "event",
  message: {
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: toolUseId }] },
  },
});

/** @param {import("./lib/types.js").RunningAgentWire[]} agents @returns {ServerMsg} */
const running = (agents) => ({ type: "running", agents });

/** @param {Partial<import("./app/src/core/state.js").RunningAgent>} [over] @returns {import("./app/src/core/state.js").RunningAgent} */
const chip = (over = {}) => ({
  id: "tu",
  label: "w",
  desc: "build",
  started: 0,
  background: true,
  ...over,
});

check("tasks snapshot replaces tasks but keeps the chat ref (identity invariant)", () => {
  const s0 = initialState();
  const s1 = reduce(s0, {
    type: "tasks",
    tasks: [{ id: "t1", title: "x", owner: "agent", status: "pending", created: "" }],
  });
  assert.equal(s1.tasks.length, 1);
  assert.notEqual(s1.tasks, s0.tasks); // changed slice → new ref
  assert.equal(s1.chat, s0.chat); // untouched slice → same ref (per-slice notify)
});

check("main assistant text appends one chat entry and sets busy", () => {
  const s = reduce(initialState(), assistant([{ type: "text", text: "hello" }]));
  assert.equal(s.chat.length, 1);
  assert.equal(s.chat[0]?.kind, "agent");
  assert.equal(s.busy, true);
});

check("a sub-agent's text goes to the activity log, not the chat", () => {
  const s = reduce(initialState(), assistant([{ type: "text", text: "working" }], "developer"));
  assert.equal(s.chat.length, 0);
  assert.equal(s.activity.at(-1)?.kind, "say");
});

check("a Task spawn adds a chip; its tool_result removes it", () => {
  let s = reduce(
    initialState(),
    assistant([
      { type: "tool_use", id: "tu", name: "Task", input: { subagent_type: "developer" } },
    ]),
  );
  assert.equal(s.running.length, 1);
  s = reduce(s, toolResult("tu"));
  assert.equal(s.running.length, 0);
});

check("a backgrounded spawn's immediate tool_result does NOT remove its chip", () => {
  let s = reduce(
    initialState(),
    assistant([
      {
        type: "tool_use",
        id: "bg",
        name: "Task",
        input: { subagent_type: "w", run_in_background: true },
      },
    ]),
  );
  s = reduce(s, toolResult("bg"));
  assert.equal(s.running.length, 1);
});

check("result clears foreground chips, keeps background, folds usage and busy", () => {
  let s = reduce(
    initialState(),
    assistant([{ type: "tool_use", id: "fg", name: "Task", input: { subagent_type: "f" } }]),
  );
  s = reduce(
    s,
    assistant([
      {
        type: "tool_use",
        id: "bg",
        name: "Task",
        input: { subagent_type: "b", run_in_background: true },
      },
    ]),
  );
  s = reduce(s, {
    type: "event",
    message: {
      type: "result",
      subtype: "success",
      total_cost_usd: 0.25,
      usage: {
        input_tokens: 100,
        output_tokens: 50,
        cache_creation_input_tokens: 200,
        cache_read_input_tokens: 4000,
      },
    },
  });
  assert.equal(s.running.length, 1);
  assert.equal(s.running[0]?.background, true);
  assert.equal(s.busy, false);
  // All four token classes are folded — cache reads included, not just in/out.
  assert.equal(s.usage.input, 100);
  assert.equal(s.usage.output, 50);
  assert.equal(s.usage.cacheCreate, 200);
  assert.equal(s.usage.cacheRead, 4000);
  assert.equal(s.usage.cost, 0.25);
});

check("idle clears busy + every running chip (the stuck-running backstop)", () => {
  let s = reduce(
    initialState(),
    assistant([
      {
        type: "tool_use",
        id: "bg",
        name: "Task",
        input: { subagent_type: "b", run_in_background: true },
      },
    ]),
  );
  s = reduce(s, assistant([{ type: "text", text: "thinking" }])); // sets busy
  assert.equal(s.running.length, 1);
  assert.equal(s.busy, true);
  s = reduce(s, { type: "idle" });
  assert.equal(s.running.length, 0); // even background chips clear: the session is over
  assert.equal(s.busy, false);
  assert.equal(s.thinking.active, false);
});

check("idle is identity-preserving when nothing is live", () => {
  const s0 = initialState();
  assert.equal(reduce(s0, { type: "idle" }), s0);
});

check("a background permission_denied logs to activity AND raises a banner", () => {
  const s = reduce(initialState(), {
    type: "permission_denied",
    toolName: "Write",
    agent: "researcher",
    reason: "asyncAgent",
    background: true,
  });
  assert.equal(s.activity.at(-1)?.kind, "deny");
  assert.equal(s.chat.at(-1)?.kind, "banner");
});

check("a foreground permission_denied logs to activity only (no banner)", () => {
  const s = reduce(initialState(), {
    type: "permission_denied",
    toolName: "Bash",
    agent: "main",
    reason: "rule",
    background: false,
  });
  assert.equal(s.activity.at(-1)?.kind, "deny");
  assert.equal(s.chat.length, 0);
});

check("running snapshot drops a stale chip absent from the authoritative set", () => {
  const s0 = { ...initialState(), running: [chip({ taskId: "task-1" })] };
  const s1 = reduce(s0, running([])); // server: nothing live → the stale-card fix
  assert.equal(s1.running.length, 0);
  assert.notEqual(s1.running, s0.running);
});

check("running snapshot keeps a just-spawned chip not yet in the set (grace window)", () => {
  const s0 = { ...initialState(), running: [chip({ started: Date.now() })] };
  const s1 = reduce(s0, running([])); // its task_started hasn't landed in the snapshot yet
  assert.equal(s1.running.length, 1);
});

check("running snapshot keeps a matched chip's client fields and merges server taskId", () => {
  const s0 = { ...initialState(), running: [chip({ started: 123, stopping: true })] };
  const s1 = reduce(
    s0,
    running([
      { taskId: "task-1", toolUseId: "tu", label: "w", desc: "x", started: 999, background: true },
    ]),
  );
  assert.equal(s1.running.length, 1);
  assert.equal(s1.running[0]?.taskId, "task-1"); // gained from the server
  assert.equal(s1.running[0]?.started, 123); // client-only field preserved
  assert.equal(s1.running[0]?.stopping, true); // client-only field preserved
});

check("running snapshot adds a server chip the client never spawned", () => {
  const s1 = reduce(
    initialState(),
    running([
      { taskId: "task-1", toolUseId: "tu2", label: "w", desc: "b", started: 5, background: true },
    ]),
  );
  assert.equal(s1.running.length, 1);
  assert.equal(s1.running[0]?.id, "tu2");
  assert.equal(s1.running[0]?.label, "w");
});

check("an equivalent running snapshot is identity-preserving (no repaint)", () => {
  const s0 = { ...initialState(), running: [chip({ started: 123, taskId: "task-1" })] };
  const s1 = reduce(
    s0,
    running([
      {
        taskId: "task-1",
        toolUseId: "tu",
        label: "w",
        desc: "build",
        started: 123,
        background: true,
      },
    ]),
  );
  assert.equal(s1.running, s0.running); // same ref → per-slice notify skips it
});

// ---- history: the session's chat timeline, merged by counter (#96, #176) ----

/** A turn a history carries: the owner's (with the cid of a typed turn) or main's.
 * @typedef {{ role: "user" | "assistant", text: string, cid?: string }} Turn */
/** Turn `i` as the server's timeline holds it: placed long before this file's live entries, with
 * a counter no live entry has. @param {Turn} t @param {number} i
 * @returns {import("./app/src/core/state.js").ChatEntry} */
const turnEntry = (t, i) => {
  const place = { at: i + 1, seq: 10_000 + i };
  if (t.role === "assistant") return { ...place, kind: "agent", who: "main", text: t.text };
  return { ...place, kind: "user", text: t.text, ...(t.cid ? { cid: t.cid } : {}) };
};
/** @param {Turn[]} turns @returns {ServerMsg} */
const history = (turns) => ({ type: "history", entries: turns.map(turnEntry) });
/** @type {Turn[]} */
const SNAP = [
  { role: "user", text: "hi" },
  { role: "assistant", text: "hello there" },
];
const SNAP_CHAT = [
  { kind: "user", text: "hi" },
  { kind: "agent", who: "main", text: "hello there" },
];
/** The chat without each entry's place (`at`, `seq`). @param {State} s */
const plain = (s) => s.chat.map(({ at: _at, seq: _seq, ...e }) => e);
/** What the chat column draws as text: the entries, then the pending typed turns (#176).
 * @param {State} s @returns {string[]} */
const drawn = (s) => [
  ...s.chat.flatMap((e) => (e.kind === "user" || e.kind === "agent" ? [e.text ?? ""] : [])),
  ...s.pendingTurns.map((t) => t.text),
];

check(
  "history merges by counter: the page's own entries keep their place; other slices kept",
  () => {
    /** @type {State} */
    const s0 = {
      ...initialState(),
      chat: [
        { kind: "banner", text: "denied", at: 5, seq: 1 },
        { kind: "user", text: "old", at: 6, seq: 2 },
        { kind: "agent", who: "main", text: "old answer", at: 7, seq: 3 },
      ],
      approvals: [
        { id: 7, key: "b#7#0", kind: "permission", boot: "b", replay: "{}", toolName: "Write" },
      ],
      tasks: [{ id: "t1", title: "x", owner: "agent", status: "pending", created: "" }],
      activity: [{ kind: "say", agent: "dev", text: "working" }],
    };
    const s1 = reduce(s0, history(SNAP));
    assert.deepEqual(plain(s1), [
      ...SNAP_CHAT,
      { kind: "banner", text: "denied" },
      { kind: "user", text: "old" },
      { kind: "agent", who: "main", text: "old answer" },
    ]);
    assert.equal(s1.approvals, s0.approvals);
    assert.equal(s1.tasks, s0.tasks);
    assert.equal(s1.activity, s0.activity);
  },
);

check("a second identical history returns the same state (no doubles)", () => {
  const s1 = reduce(initialState(), history(SNAP));
  assert.equal(reduce(s1, history(SNAP)), s1);
  assert.deepEqual(plain(s1), SNAP_CHAT);
});

check("a longer history adds only its new entry; a shorter one removes nothing", () => {
  const two = reduce(initialState(), history(SNAP));
  const more = reduce(two, history([...SNAP, { role: "user", text: "more" }]));
  assert.deepEqual(plain(more), [...SNAP_CHAT, { kind: "user", text: "more" }]);
  const fewer = reduce(more, history([SNAP[0] ?? { role: "user", text: "" }]));
  assert.equal(fewer, more);
});

check("a history carrying the live main message's entry gives the same chat as live", () => {
  /** @type {ContentBlock[]} */
  const content = [
    { type: "text", text: " one " },
    { type: "tool_use", id: "u1", name: "Read", input: { file_path: "/a" } },
    { type: "text", text: "two" },
  ];
  const live = reduce(initialState(), assistant(content));
  const item = chatItem({ type: "assistant", message: { content } });
  assert.equal(live.chat.length, 1);
  assert.equal(live.chat[0]?.text, item?.text);
  assert.equal(live.activity.length > 0, true); // the tool use is still recorded
  const reloaded = reduce(initialState(), { type: "history", entries: live.chat });
  assert.deepEqual(reloaded.chat, live.chat);
});

check(
  "an assistant text is never filtered by its first characters; a sub-agent message adds no main entry",
  () => {
    for (const text of ["<div>x</div>", "Caveat: the build is red", "<system-reminder>x"]) {
      const s = reduce(initialState(), assistant([{ type: "text", text }]));
      assert.equal(s.chat.length, 1, text);
      assert.equal(s.chat[0]?.kind, "agent");
      assert.equal(s.chat[0]?.text, text);
    }
    const sub = reduce(initialState(), {
      type: "event",
      message: {
        type: "assistant",
        parent_tool_use_id: "tu9",
        message: { content: [{ type: "text", text: "from a sub-agent" }] },
      },
    });
    assert.equal(sub.chat.length, 0);
  },
);

check("an assistant event with no text blocks adds no chat entry and does not throw", () => {
  const onlyTool = reduce(
    initialState(),
    assistant([{ type: "tool_use", id: "u2", name: "Read", input: { file_path: "/a" } }]),
  );
  assert.equal(onlyTool.chat.length, 0);
  const empty = reduce(initialState(), assistant([]));
  assert.equal(empty.chat.length, 0);
});

// ---- a typed turn the server has not confirmed survives a chat replace (#96) ----

/** The state store.js addUser builds: the turn pending, not yet in the chat (#176).
 * @param {State} s @param {string} text @param {string} cid @returns {State} */
const typed = (s, text, cid) => ({ ...s, pendingTurns: [...s.pendingTurns, { cid, text }] });
/** The server's ack of a typed turn (stamped by `reduce` with the owner's entry).
 * @param {string} cid @param {string} [text] @returns {ServerMsg} */
const ack = (cid, text = "go") => ({ type: "user_ack", cid, text });
/** How many times `text` is drawn as a user turn (an entry or a pending turn).
 * @param {State} s @param {string} text */
const count = (s, text) =>
  s.chat.filter((e) => e.kind === "user" && e.text === text).length +
  s.pendingTurns.filter((t) => t.text === text).length;

check("user_ack moves the turn from pendingTurns into the chat as the server's entry", () => {
  const s1 = typed(initialState(), "go", "c1");
  const s2 = reduce(s1, ack("c1"));
  assert.deepEqual(s2.pendingTurns, []);
  assert.deepEqual(plain(s2), [{ kind: "user", text: "go", cid: "c1" }]);
});

check(
  "a turn typed while disconnected survives a history without it, once, and stays pending",
  () => {
    const s1 = typed(initialState(), "go", "c1");
    const s2 = reduce(s1, history(SNAP));
    assert.deepEqual(drawn(s2), ["hi", "hello there", "go"]);
    assert.equal(s2.pendingTurns, s1.pendingTurns); // same pending list
    const s3 = reduce(s2, history(SNAP));
    assert.equal(s3, s2); // equal result keeps the references
    const s4 = reduce(s3, ack("c1"));
    assert.deepEqual(s4.pendingTurns, []);
    // the server's history holds the acknowledged turn's entry, with its counter
    const s5 = reduce(s4, { type: "history", entries: [...SNAP.map(turnEntry), ...s4.chat] });
    assert.equal(count(s5, "go"), 1);
    assert.deepEqual(s5.pendingTurns, []);
  },
);

check(
  "a lost ack: a history holding the pending cid shows the turn once and clears the cid",
  () => {
    const s1 = typed(initialState(), "go", "c1");
    const s2 = reduce(s1, history([...SNAP, { role: "user", text: "go", cid: "c1" }]));
    assert.equal(count(s2, "go"), 1);
    assert.deepEqual(s2.pendingTurns, []);
    assert.equal(s2.chat.length, 3);
  },
);

/** The cids still pending. @param {State} s */
const cids = (s) => s.pendingTurns.map((t) => t.cid);

check("two pending turns keep their original order after a replace", () => {
  const s1 = typed(typed(initialState(), "first", "c1"), "second", "c2");
  const s2 = reduce(s1, history(SNAP));
  assert.deepEqual(drawn(s2), ["hi", "hello there", "first", "second"]);
  assert.deepEqual(cids(s2), ["c1", "c2"]);
});

check(
  "an acknowledged local turn that is not in the history stays: a history never replaces",
  () => {
    const s1 = reduce(typed(initialState(), "go", "c1"), ack("c1"));
    const s2 = reduce(s1, history(SNAP));
    assert.deepEqual(plain(s2), [...SNAP_CHAT, { kind: "user", text: "go", cid: "c1" }]);
    assert.equal(count(s2, "go"), 1);
  },
);

check("user_ack with no entry for an unknown cid returns the same state object", () => {
  const s1 = typed(initialState(), "go", "c1");
  assert.equal(fold(s1, ack("zzz")), s1);
});

check(
  "a second tab: a history item with a cid this page never typed shows once, pendingTurns unchanged",
  () => {
    const s1 = typed(initialState(), "mine", "c1");
    const s2 = reduce(s1, history([...SNAP, { role: "user", text: "theirs", cid: "other" }]));
    assert.equal(count(s2, "theirs"), 1);
    assert.deepEqual(cids(s2), ["c1"]);
    assert.deepEqual(drawn(s2), ["hi", "hello there", "theirs", "mine"]);
  },
);
// ---- a pending typed turn matches a cid-less snapshot item by text (#96) ----

/** @param {string} text @returns {Turn} */
const storedUser = (text) => ({ role: "user", text });

check("lost ack then disk resume: a cid-less stored turn absorbs the pending turn", () => {
  const s1 = typed(initialState(), "go", "c1");
  const items = [...SNAP, storedUser("go")];
  const s2 = reduce(s1, history(items));
  assert.equal(count(s2, "go"), 1);
  assert.deepEqual(s2.pendingTurns, []);
  assert.deepEqual(plain(s2), [...SNAP_CHAT, { kind: "user", text: "go" }]);
  assert.equal(reduce(s2, history(items)), s2);
});

check("two pending turns, one cid-less item: the newer is absorbed, the older stays", () => {
  const s1 = typed(typed(initialState(), "go", "c1"), "go", "c2");
  const older = s1.pendingTurns[0];
  const s2 = reduce(s1, history([...SNAP, storedUser("go")]));
  assert.deepEqual(cids(s2), ["c1"]);
  assert.equal(s2.pendingTurns[0], older); // same object, drawn after the snapshot
  assert.deepEqual(plain(s2), [...SNAP_CHAT, { kind: "user", text: "go" }]);
  assert.equal(count(s2, "go"), 2);
});

check("two pending turns, two cid-less items: both absorbed, none kept locally", () => {
  const s1 = typed(typed(initialState(), "go", "c1"), "go", "c2");
  const items = [storedUser("go"), ...SNAP, storedUser("go")];
  const s2 = reduce(s1, history(items));
  assert.deepEqual(s2.pendingTurns, []);
  assert.equal(count(s2, "go"), 2); // each item used once, not twice
  assert.deepEqual(drawn(s2), ["go", "hi", "hello there", "go"]); // snapshot order unchanged
  assert.ok(s2.chat.every((e) => !("cid" in e)));
});

check("a different text is not absorbed: the pending turn is kept and stays pending", () => {
  const s1 = typed(initialState(), "go", "c1");
  const s2 = reduce(s1, history([...SNAP, storedUser("stop")]));
  assert.deepEqual(cids(s2), ["c1"]);
  assert.deepEqual(drawn(s2), ["hi", "hello there", "stop", "go"]);
  assert.equal(s2.pendingTurns, s1.pendingTurns);
});

check("a snapshot item with another cid and the same text does not absorb the turn", () => {
  const s1 = typed(initialState(), "go", "c1");
  const s2 = reduce(s1, history([...SNAP, { role: "user", text: "go", cid: "other" }]));
  assert.deepEqual(cids(s2), ["c1"]);
  assert.equal(count(s2, "go"), 2);
  assert.equal(s2.pendingTurns, s1.pendingTurns);
});

check("trimming: whitespace and multi-line local text match the stored trimmed text", () => {
  const s1 = typed(typed(initialState(), "  go  \n", "c1"), "a\nb\n", "c2");
  const s2 = reduce(s1, history([...SNAP, storedUser("go"), storedUser("a\nb")]));
  assert.deepEqual(s2.pendingTurns, []);
  assert.deepEqual(drawn(s2), ["hi", "hello there", "go", "a\nb"]);
});

check("an assistant item with the same text and no cid never absorbs a pending turn", () => {
  const s1 = typed(initialState(), "go", "c1");
  const s2 = reduce(s1, history([...SNAP, { role: "assistant", text: "go" }]));
  assert.deepEqual(cids(s2), ["c1"]);
  assert.equal(drawn(s2).length, 4);
  assert.equal(s2.pendingTurns, s1.pendingTurns);
  assert.equal(absorbByText([{ cid: "c1", text: "go" }], [turnEntry({ role: "assistant", text: "go" }, 0)]).size, 0); // prettier-ignore
});

console.log(`\n${passed} checks passed`);
