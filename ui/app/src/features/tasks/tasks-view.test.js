// Pure tests for the tasks board rules (tasks-view.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { OTHER_LINE } from "../approvals/card-rules.js";
import {
  agentsNow,
  agentsNowLine,
  boardList,
  makeAnswerLatch,
  retireStep,
  rowKey,
  rowView,
  tickStamps,
  waitingSessions,
} from "./tasks-view.js";

/** @typedef {import("../../../../lib/types.js").Task} Task */

const TICK = { pending: "○", in_progress: "◐", done: "✓" };
const NEXT = { pending: "in_progress", in_progress: "done", done: "pending" };

/** @param {Partial<Task>} p @returns {Task} */
const task = (p) => ({ id: "t1", title: "x", owner: "user", status: "pending", created: "", ...p });

/** @param {Partial<Task>} p */
const view = (p) => rowView(task(p), TICK, NEXT);

void test("board: the objective is pinned first, the rest keep their order", () => {
  const tasks = [
    task({ id: "a" }),
    task({ id: "b" }),
    task({ id: "o", kind: "objective" }),
    task({ id: "c" }),
  ];
  assert.deepEqual(
    boardList(tasks, new Set()).visible.map((t) => t.id),
    ["o", "a", "b", "c"],
  );
});

void test("board: this session's goal and the shared one are pinned; another session's shows unpinned, marked", () => {
  const tasks = [
    task({ id: "a" }),
    task({ id: "gb", kind: "objective", session: "B" }),
    task({ id: "ga", kind: "objective", session: "A" }),
    task({ id: "gs", kind: "objective" }),
  ];
  const others = new Set(["B"]);
  assert.deepEqual(
    boardList(tasks, new Set(), others).visible.map((t) => t.id),
    ["ga", "gs", "a", "gb"],
  );
  assert.equal(rowView(task({ kind: "objective", session: "B" }), TICK, NEXT, others).owner.label, "Objective · other session"); // prettier-ignore
  assert.equal(rowView(task({ kind: "objective", session: "A" }), TICK, NEXT, others).owner.label, "Objective"); // prettier-ignore
});

// #271 fix round 1: the server's rule, a goal whose session is gone is the shared one.
void test("board: a goal whose session is not another live session is pinned and unmarked", () => {
  const gone = task({ id: "gone", kind: "objective", session: "A" });
  assert.deepEqual(
    boardList([task({ id: "a" }), gone], new Set(), new Set()).visible.map((t) => t.id),
    ["gone", "a"],
  );
  assert.equal(rowView(gone, TICK, NEXT, new Set(["C"])).owner.label, "Objective");
});

void test("#327 A's page with B open: B's task, goal and held issue hidden; B's card and to-do, the persistent and the free issue shown; B closed: its issue shows again", () => {
  /** @param {string} id @param {string} [session] */
  const flow = (id, session) => task({ id, owner: "agent", kind: "flow", flow: /** @type {Task["flow"]} */ (/** @type {unknown} */ ({ issue: id, at: "build", ...(session ? { session } : {}) })) }); // prettier-ignore
  const tasks = [
    task({ id: "ta", owner: "agent", session: "A" }),
    task({ id: "tb", owner: "agent", session: "B" }),
    task({ id: "gb", kind: "objective", session: "B" }),
    flow("fb", "B"),
    flow("free"),
    task({ id: "cb", kind: "question", askedBy: "B" }),
    task({ id: "db", session: "B" }),
    task({ id: "pb", owner: "agent", session: "B", persistent: true }),
  ];
  const ids = (/** @type {Set<string>} */ others) => boardList(tasks, new Set(), others, "A").visible.map((t) => t.id); // prettier-ignore
  assert.deepEqual(ids(new Set(["B"])), ["ta", "free", "cb", "db", "pb"]);
  assert.deepEqual(ids(new Set()), ["ta", "fb", "free", "cb", "db", "pb"]);
  assert.deepEqual(waitingSessions([{ key: "k1", id: "A", waiting: "mine" }, { key: "k2", id: "B", waiting: "Allow?" }, { key: "k3", id: "C" }], "k1"), [{ key: "k2", text: "Allow?", href: "?session=k2" }]); // prettier-ignore
});

void test("board: dismissed tasks are hidden", () => {
  const tasks = [task({ id: "a", status: "done" }), task({ id: "b" })];
  assert.deepEqual(
    boardList(tasks, new Set(["a"])).visible.map((t) => t.id),
    ["b"],
  );
});

void test("board: the live count is shown tasks not done", () => {
  const tasks = [
    task({ id: "a", status: "done" }),
    task({ id: "b", status: "in_progress" }),
    task({ id: "c" }),
  ];
  assert.equal(boardList(tasks, new Set(["c"])).live, 1);
});

void test("board: a setup question is off the list and out of the count, every setup kind", () => {
  // Named here, not read from SETUP_ORDER, so a kind dropped from the list fails this test.
  const kinds = /** @type {const} */ ([
    "develop",
    "branches",
    "worktree",
    "default-stop",
    "go-live",
  ]);
  for (const preset of kinds) {
    const tasks = [
      task({ id: "s", kind: "question", preset }),
      task({ id: "q", kind: "question" }),
    ];
    const { visible, live } = boardList(tasks, new Set());
    assert.deepEqual(
      visible.map((t) => t.id),
      ["q"],
      preset,
    );
    assert.equal(live, 1, preset);
  }
});

void test("board: a how-far question and an ordinary question still show and count", () => {
  const tasks = [
    task({ id: "h", kind: "question", preset: "how-far" }),
    task({ id: "q", kind: "question" }),
  ];
  const { visible, live } = boardList(tasks, new Set());
  assert.deepEqual(
    visible.map((t) => t.id),
    ["h", "q"],
  );
  assert.equal(live, 2);
});

/** An open flow row of issue `issue` (#305). @param {string} id @param {string} issue */
const flowRow = (id, issue) =>
  task({
    id,
    kind: "flow",
    owner: "agent",
    status: "in_progress",
    flow: /** @type {Task["flow"]} */ (/** @type {unknown} */ ({ issue, at: "build" })),
  });
/** An agent task. @param {string} id @param {Partial<Task>} p */
const agentTask = (id, p) => task({ id, owner: "agent", agent: "background", ...p });

void test("#305 board: an issue's agent tasks go under its flow row; no issue, no row or another kind stay", () => {
  const tasks = [
    agentTask("early", { issue: 84, agentId: "h1" }),
    flowRow("f84", "84"),
    flowRow("fx", "x#7"),
    agentTask("none", {}),
    agentTask("orphan", { issue: 99 }),
    agentTask("keyed", { issue: "X#7", agentId: "h3" }),
    agentTask("late", { issue: "#84", agentId: "h2", status: "done" }),
    task({ id: "todo", issue: 84 }),
    task({ id: "q", kind: "question", owner: "agent", issue: 84 }),
  ];
  const { visible, live, groups } = boardList(tasks, new Set());
  assert.deepEqual(
    visible.map((t) => t.id),
    ["f84", "fx", "none", "orphan", "todo", "q"],
  );
  assert.deepEqual(
    groups.get("f84")?.tasks.map((t) => t.id),
    ["early", "late"],
  );
  assert.equal(groups.get("f84")?.agentsNow, 1, "a done task's agent is not working now");
  assert.deepEqual(
    groups.get("fx")?.tasks.map((t) => t.id),
    ["keyed"],
  );
  assert.equal(live, 8, "a grouped task still counts");
});

void test("#305 board: a closed or dismissed flow row takes no tasks", () => {
  const closed = { ...flowRow("f", "84"), status: /** @type {const} */ ("done") };
  const a = agentTask("a", { issue: 84 });
  assert.equal(boardList([closed, a], new Set()).groups.size, 0);
  assert.equal(boardList([flowRow("f", "84"), a], new Set(["f"])).groups.size, 0);
});

void test("#305 agents now: distinct open agents by id, else label; the line names them", () => {
  const tasks = [
    agentTask("a", { agentId: "h1" }),
    agentTask("b", { agentId: "h1" }),
    agentTask("c", { agentId: "h2" }),
    agentTask("d", { agent: "developer" }),
    agentTask("e", { agentId: "h3", status: "done" }),
  ];
  assert.equal(agentsNow(tasks), 3);
  assert.equal(agentsNowLine(2), "2 agents now");
  assert.equal(agentsNowLine(1), "1 agent now");
  assert.equal(agentsNowLine(0), null);
});

void test("retire: every task not done leaves dismissed and has its countdown cancelled", () => {
  const tasks = [
    task({ id: "a" }),
    task({ id: "b", status: "done" }),
    task({ id: "c", status: "in_progress" }),
  ];
  assert.deepEqual(retireStep(tasks, new Set(["a", "b"])).revive, ["a", "c"]);
});

void test("retire: shown done tasks are armed, dismissed ones are not", () => {
  const tasks = [
    task({ id: "a", status: "done" }),
    task({ id: "b", status: "done" }),
    task({ id: "c" }),
  ];
  assert.deepEqual(retireStep(tasks, new Set(["b"])).arm, ["a"]);
});

void test("row: a flow row has no tick; others get the glyph and 'mark <next>'", () => {
  assert.equal(view({ kind: "flow" }).tick, null);
  assert.deepEqual(view({ status: "in_progress" }).tick, {
    glyph: "◐",
    title: "mark done",
    next: "done",
  });
});

void test("row: an agent-owned task with a known agent is stamped and tinted", () => {
  const v = view({ owner: "agent", agent: "developer" });
  assert.deepEqual(v.owner, {
    className: "owner-chip owner-agent identified",
    title: "Developer",
    sigil: "D",
    label: "Developer",
    color: "oklch(0.79 0.12 60)",
  });
  assert.ok(v.classes.includes("identified"));
});

void test("row: an agent-owned task with no agent gets the generic stamp", () => {
  const v = view({ owner: "agent" });
  assert.deepEqual(v.owner, {
    className: "owner-chip owner-agent",
    title: "",
    sigil: "A",
    label: "Agent",
    color: null,
  });
  assert.deepEqual(v.classes, ["status-pending", "owner-agent"]);
});

void test("row: the objective reads 'Objective', a question 'You', an owner to-do 'ASYNC TODO'", () => {
  const o = view({ kind: "objective" });
  assert.equal(o.owner.label, "Objective");
  assert.ok(o.classes.includes("kind-objective"));
  assert.equal(view({ kind: "question" }).owner.label, "You");
  assert.equal(view({}).owner.label, "ASYNC TODO");
});

void test("row: a flow row reads 'Flow' with no sigil, colour or identified class", () => {
  const v = view({ kind: "flow", owner: "agent", agent: "developer" });
  assert.deepEqual(v.owner, {
    className: "owner-chip owner-flow",
    title: "",
    sigil: null,
    label: "Flow",
    color: null,
  });
  assert.deepEqual(v.classes, ["status-pending", "owner-agent", "kind-flow"]);
});

void test("row: flow slices are sorted by n with mark, class and tip", () => {
  const slices = [
    { n: 2, title: "two", text: "", done: false },
    { n: 1, title: "one", text: "", done: true },
  ];
  const flow = /** @type {Task["flow"]} */ (/** @type {unknown} */ ({ design: { slices } }));
  assert.deepEqual(view({ kind: "flow", flow }).slices, [
    { n: 1, title: "one", mark: "✓", className: "task-slice slice-done", tip: "Slice 1: finished" },
    { n: 2, title: "two", mark: "○", className: "task-slice slice-open", tip: "Slice 2: open" },
  ]);
});

void test("row: no slices for a flow row without a design, nor for a non-flow row carrying one", () => {
  const slices = [{ n: 1, title: "x", text: "", done: false }];
  const flow = /** @type {Task["flow"]} */ (/** @type {unknown} */ ({ design: { slices } }));
  const gone = /** @type {Task["flow"]} */ (/** @type {unknown} */ ({ design: null }));
  assert.deepEqual(view({ kind: "flow" }).slices, []);
  assert.deepEqual(view({ kind: "flow", flow: gone }).slices, []);
  assert.deepEqual(view({ flow }).slices, []);
});

void test("row: question options carry label and meaning (empty when none)", () => {
  const q = view({
    kind: "question",
    options: ["yes", { label: "no", meaning: "stop here" }],
  }).question;
  assert.deepEqual(q, {
    options: [
      { label: "yes", meaning: "" },
      { label: "no", meaning: "stop here" },
    ],
    // #230: the rest of the one card view (cardParts); typed words are Other (#288).
    why: null,
    findings: null,
    typedLine: OTHER_LINE,
    answered: null,
  });
  assert.equal(view({}).question, null);
});

void test("row: an answered question shows the answer text; an empty note is none", () => {
  const v = view({ kind: "question", answer: "go", note: "" });
  assert.equal(v.question?.answered, "✓ go");
  assert.equal(v.note, null);
});

void test("stamp: only a flip to done from a known status that was not done", () => {
  assert.equal(tickStamps("pending", "done"), true);
  assert.equal(tickStamps(undefined, "done"), false);
  assert.equal(tickStamps("done", "done"), false);
  assert.equal(tickStamps("done", "pending"), false);
});

void test("latch: two takes in a row, the first gets the trimmed text, the second null", () => {
  const latch = makeAnswerLatch();
  assert.equal(latch.take("  yes ", true), "yes");
  assert.equal(latch.taken(), true);
  assert.equal(latch.take("no", true), null);
});

void test("latch: blank text returns null and does not latch", () => {
  const latch = makeAnswerLatch();
  assert.equal(latch.take("   ", true), null);
  assert.equal(latch.taken(), false);
  assert.equal(latch.take("yes", true), "yes");
});

void test("latch: after release a take goes again", () => {
  const latch = makeAnswerLatch();
  latch.take("yes", true);
  latch.release();
  assert.equal(latch.take("no", true), "no");
});

void test("latch: a close releases only an answer on the wire for an unsettled task", () => {
  const sentOpen = makeAnswerLatch();
  sentOpen.take("yes", true);
  assert.equal(sentOpen.onConnection(true, false), false);
  assert.equal(sentOpen.onConnection(false, false), true);
  assert.equal(sentOpen.take("yes", false), "yes");
  const settled = makeAnswerLatch();
  settled.take("yes", true);
  assert.equal(settled.onConnection(false, true), false);
  assert.equal(settled.taken(), true);
  const queued = makeAnswerLatch();
  queued.take("yes", false);
  assert.equal(queued.onConnection(false, false), false);
  assert.equal(queued.take("again", false), null);
  assert.equal(queued.onConnection(true, false), false);
  assert.equal(queued.onConnection(false, false), true);
  assert.equal(makeAnswerLatch().onConnection(false, false), false);
});

void test("latch: a refreshed unsettled task releases it; an unchanged or answered one keeps it", () => {
  const refreshed = makeAnswerLatch();
  refreshed.take("my words", true, "s1");
  assert.equal(refreshed.onTask("s1", false), false, "same stamp: still waiting for the server");
  assert.equal(refreshed.take("again", true, "s1"), null, "no double send");
  assert.equal(refreshed.onTask("s2", false), true, "own words kept or re-asked");
  assert.equal(refreshed.take("yes", true, "s2"), "yes");
  const answered = makeAnswerLatch();
  answered.take("yes", true, "s1");
  assert.equal(answered.onTask("s2", true), false, "settled stays latched");
  assert.equal(answered.taken(), true);
  assert.equal(makeAnswerLatch().onTask("s2", false), false, "nothing taken, nothing released");
});

void test("row key: same task keeps it, a reused id gets a new one, no created falls back to id", () => {
  const first = task({ id: "t1", created: "2026-12-07T10:00:00.000Z" });
  const again = task({ id: "t1", created: "2026-12-07T10:00:00.000Z", answer: "yes" });
  const reused = task({ id: "t1", created: "2026-12-07T10:05:00.000Z" });
  assert.equal(rowKey(first), rowKey(again));
  assert.notEqual(rowKey(first), rowKey(reused));
  assert.equal(rowKey(task({ id: "t1", created: "" })), "t1");
});
