// The turn-end nudge (#112 R12): the pure decision turnEndNudge, turnEndOf on the SDK result
// fields, and the send through the real path (runWithRetry → makeTurnEnd → the inbox) with a fake
// query and a fake inbox — no SDK, no server.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { turnEndNudge, turnEndOf, nudgeText, makeTurnEnd, countPushes } =
  await import("./turn-end.js");
const { runWithRetry } = await import("./stream.js");
const { installFeatures } = await import("../start/install-features.js");

installFeatures();

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("./stream.js").SDKMessage} SDKMessage */

const TEXT_84 =
  "[System] The turn ended while issue #84 is mid-work with nothing waiting on the owner. " +
  "Continue the work, or open a card with mcp__ui__ask (issue 84) if the owner must decide.";

/** An open flow task of issue 84 at `at`. @param {string} at @param {number} [fix] @returns {Task} */
const flow = (at, fix = 0) => ({
  id: "t1",
  title: `#84 · ${at}`,
  owner: "agent",
  status: "in_progress",
  kind: "flow",
  flow: { issue: "84", at, triage: 0, fix },
  created: "",
});
/** A board question. @param {"pending" | "done"} status @param {number} [issue] @returns {Task} */
const question = (status, issue) => ({
  id: "t2",
  title: "which way?",
  owner: "user",
  status,
  kind: "question",
  ...(issue != null ? { issue } : {}),
  created: "",
});
/** @param {Partial<Parameters<typeof turnEndNudge>[0]>} over */
const decide = (over) =>
  turnEndNudge({
    tasks: [flow("build")],
    pendingCards: 0,
    runningAgents: 0,
    ended: "done",
    ...over,
  });

test("mid-work, nothing waiting, no agent, clean end → the nudge naming the issue", () => {
  const res = decide({});
  assert.equal(res?.nudge, TEXT_84);
  assert.equal(nudgeText("84"), TEXT_84);
});

test("not sent at an owner stop (design, waiting-owner) or with no open flow issue", () => {
  assert.equal(decide({ tasks: [flow("design")] }), null);
  assert.equal(decide({ tasks: [flow("waiting-owner")] }), null);
  assert.equal(decide({ tasks: [] }), null);
  assert.equal(decide({ tasks: [{ ...flow("build"), status: "done" }] }), null);
});

test("not sent while the issue waits for another issue (#153): that issue's landing moves it on", () => {
  const waiting = { ...flow("waiting-issue"), flow: { issue: "84", at: "waiting-issue", from: "build", waitsFor: "85", triage: 0, fix: 0 } }; // prettier-ignore
  assert.equal(decide({ tasks: [waiting] }), null);
});

test("not sent with a page card open or an open board question that may be about the issue", () => {
  assert.equal(decide({ pendingCards: 1 }), null);
  assert.equal(decide({ tasks: [flow("build"), question("pending")] }), null);
  assert.equal(decide({ tasks: [flow("build"), question("pending", 84)] }), null);
  assert.equal(decide({ tasks: [flow("build"), question("pending", 85)] })?.nudge, TEXT_84);
});

test("not sent while a sub-agent runs", () => {
  assert.equal(decide({ runningAgents: 1 }), null);
});

test("not sent when the turn ended in an error, was interrupted, or the owner typed", () => {
  /** @param {object} r */
  const end = (r) =>
    turnEndOf(/** @type {SDKMessage} */ (/** @type {unknown} */ ({ type: "result", ...r })));
  assert.equal(end({ subtype: "success", is_error: false }), "done");
  assert.equal(end({ subtype: "success", is_error: false, terminal_reason: "completed" }), "done");
  assert.equal(end({ subtype: "success", is_error: true }), "error");
  assert.equal(end({ subtype: "error_during_execution", is_error: true }), "error");
  assert.equal(
    end({ subtype: "error_during_execution", terminal_reason: "aborted_streaming" }),
    "interrupted",
  );
  assert.equal(
    end({ subtype: "success", is_error: false, terminal_reason: "aborted_tools" }),
    "interrupted",
  );
  assert.equal(decide({ ended: "error" }), null);
  assert.equal(decide({ ended: "interrupted" }), null);
  assert.equal(decide({ ownerTyped: true }), null);
});

test("no loop: the same issue in the same state is not nudged twice; a move or an answered card re-arms it", () => {
  const first = decide({});
  assert.ok(first);
  const nudged = new Map([["84", first.key]]);
  assert.equal(decide({ nudged }), null);
  assert.equal(decide({ tasks: [flow("fix", 1)], nudged })?.nudge, TEXT_84);
  assert.equal(decide({ tasks: [flow("build"), question("done")], nudged })?.nudge, TEXT_84);
});

/** An open flow task of issue `n` at `at`. @param {string} n @param {string} [at] @returns {Task} */
const flowOf = (n, at = "build") => ({
  ...flow(at),
  id: `f${n}`,
  flow: { issue: n, at, triage: 0, fix: at === "fix" ? 1 : 0 },
});

test("no loop over two mid-work issues: 84, then 85, then nothing on the third turn end; only an issue's own change re-arms it", () => {
  const tasks = [flowOf("84"), flowOf("85")];
  /** @type {Map<string, string>} */
  const nudged = new Map();
  const seen = [];
  for (let turn = 0; turn < 3; turn++) {
    const res = decide({ tasks, nudged });
    seen.push(res?.issue ?? null);
    if (res) nudged.set(res.issue, res.key);
  }
  assert.deepEqual(seen, ["84", "85", null]);
  assert.equal(decide({ tasks: [flowOf("84"), flowOf("85", "fix")], nudged })?.issue, "85");
});

/** #84 held by session `s` (`flow.session`, #271). @param {string} s @returns {Task} */
const heldBy = (s) => ({ ...flow("build"), flow: { issue: "84", at: "build", triage: 0, fix: 0, session: s } }); // prettier-ignore
/** Only session A and B are live. @param {string} k */
const isLive = (k) => k === "A" || k === "B";

test("#271: another live session's issue is not nudged; its holder's, a gone holder's, and an old flow's are", () => {
  assert.equal(decide({ tasks: [heldBy("A")], own: { session: "B", isLive } }), null);
  assert.equal(decide({ tasks: [heldBy("A")], own: { session: "A", isLive } })?.nudge, TEXT_84);
  assert.equal(decide({ tasks: [heldBy("C")], own: { session: "B", isLive } })?.nudge, TEXT_84);
  assert.equal(decide({ tasks: [flow("build")], own: { session: "B", isLive } })?.nudge, TEXT_84);
});

test("#271: a free question holds only its asker's issues", () => {
  const asked = (/** @type {string} */ k) => ({ ...question("pending"), askedBy: k });
  const own = { session: "A", isLive };
  assert.equal(decide({ tasks: [heldBy("A"), asked("A")], own }), null);
  assert.equal(decide({ tasks: [heldBy("A"), asked("B")], own })?.nudge, TEXT_84);
  assert.equal(decide({ tasks: [heldBy("A"), question("pending")], own }), null, "no asker: as before"); // prettier-ignore
});

const CLEAN = { type: "result", subtype: "success", is_error: false };

/** The hook over a fake inbox and a board the test changes between turn ends; `end` runs one
 * clean turn end and waits past the grace. @param {Task[]} board */
function hook(board) {
  /** @type {string[]} */
  const sent = [];
  const inbox = countPushes({
    push: (/** @type {import("./stream.js").SDKUserMessage} */ m) => {
      const content = /** @type {{ text: string }[]} */ (m.message.content);
      sent.push(content[0]?.text ?? "");
    },
  });
  const onTurnEnd = makeTurnEnd({
    readTasks: () => board,
    pending: { size: 0 },
    runningAgents: () => 0,
    inbox,
    busy: { value: false },
    abort: new AbortController(),
    graceMs: 1,
  });
  const end = async () => {
    onTurnEnd(/** @type {SDKMessage} */ (/** @type {unknown} */ (CLEAN)));
    await new Promise((r) => setTimeout(r, 15));
  };
  return { sent, end };
}

test("real hook: two mid-work issues get one nudge each over four turn ends, then none", async () => {
  const { sent, end } = hook([flowOf("84"), flowOf("85")]);
  for (let turn = 0; turn < 4; turn++) await end();
  assert.deepEqual(sent, [TEXT_84, nudgeText("85")]);
});

test("real hook: the record is bounded; an issue whose flow closed leaves it and is nudged again when it reopens", async () => {
  const board = [flowOf("84")];
  const { sent, end } = hook(board);
  await end();
  board[0] = { ...flowOf("84"), status: "done" };
  await end();
  board[0] = flowOf("84");
  await end();
  assert.deepEqual(sent, [TEXT_84, TEXT_84]);
});

/** Run fake main turns, each ending with one of `results`, through runWithRetry and the real hook;
 * return what the fake inbox received after the grace (the owner's first message left out).
 * @param {{ tasks: Task[], results?: object[], pending?: number, running?: number,
 *   typeDuringTurn?: boolean, typeDuringGrace?: boolean }} o */
async function realPath({ tasks, results = [CLEAN], pending = 0, running = 0, ...o }) {
  /** @type {{ text?: string }[]} */
  const received = [];
  const inbox = countPushes({
    push: (/** @type {import("./stream.js").SDKUserMessage} */ m) =>
      void received.push(/** @type {{ text?: string }} */ (/** @type {unknown} */ (m))),
  });
  const busy = { value: false };
  const abort = new AbortController();
  const onTurnEnd = makeTurnEnd({
    readTasks: () => tasks,
    pending: new Map(Array.from({ length: pending }, (_, i) => [i, {}])),
    runningAgents: () => running,
    inbox,
    busy,
    abort,
    graceMs: 5,
  });
  inbox.push(/** @type {any} */ ({ type: "user", text: "owner's first message" }));
  if (o.typeDuringTurn) inbox.push(/** @type {any} */ ({ type: "user", text: "owner mid-turn" }));
  await runWithRetry({
    makeQuery: () =>
      /** @type {any} */ ({
        async *[Symbol.asyncIterator]() {
          for (const r of results) {
            yield r;
            // the owner types right after the turn ended, inside the grace
            if (o.typeDuringGrace)
              inbox.push(/** @type {any} */ ({ type: "user", text: "owner again" }));
            await new Promise((done) => setTimeout(done, 20)); // past the grace
          }
        },
      }),
    trackMessage: () => {},
    trackDeps: {
      agentByTool: new Map(),
      bgSpawns: new Set(),
      bgBoard: new Map(),
      runningByTask: new Map(),
      send: () => {},
    },
    send: () => {},
    abort,
    busy,
    session: {},
    inbox,
    resumeId: null,
    onTurnEnd,
    activity: { lastLine: "", runningAgents: 0, activitySeq: 0 },
  });
  await new Promise((r) => setTimeout(r, 30));
  return received.slice(1);
}

test("real path: the nudge is pushed once into the session inbox, also over two turn ends in the same state", async () => {
  const sent = await realPath({ tasks: [flow("build")], results: [CLEAN, CLEAN] });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], {
    type: "user",
    parent_tool_use_id: null,
    message: { role: "user", content: [{ type: "text", text: TEXT_84 }] },
  });
});

test("real path: nothing reaches the session at an owner stop, with a card, an agent, an error, an interrupt, or owner input", async () => {
  const build = [flow("build")];
  assert.deepEqual(await realPath({ tasks: [flow("design")] }), []);
  assert.deepEqual(await realPath({ tasks: [] }), []);
  assert.deepEqual(await realPath({ tasks: build, pending: 1 }), []);
  assert.deepEqual(await realPath({ tasks: [...build, question("pending")] }), []);
  assert.deepEqual(await realPath({ tasks: build, running: 1 }), []);
  const error = { type: "result", subtype: "error_during_execution", is_error: true, errors: [] };
  assert.deepEqual(await realPath({ tasks: build, results: [error] }), []);
  const stopped = { ...CLEAN, terminal_reason: "aborted_streaming" };
  assert.deepEqual(await realPath({ tasks: build, results: [stopped] }), []);
  const mid = await realPath({ tasks: build, typeDuringTurn: true });
  assert.deepEqual(
    mid.map((m) => m.text),
    ["owner mid-turn"],
  );
  const grace = await realPath({ tasks: build, typeDuringGrace: true });
  assert.deepEqual(
    grace.map((m) => m.text),
    ["owner again"],
  );
});

/** Flow 84 in Build with a Design of two slices. @param {boolean} done1 @param {number} [reds2]
 * @returns {Task} */
const building = (done1, reds2) => {
  const base = flow("build");
  const slice = (/** @type {number} */ n, /** @type {boolean} */ done, /** @type {number | undefined} */ reds) => ({ n, title: `s${n}`, text: "", done, ...(reds != null ? { reds } : {}) }); // prettier-ignore
  const design = { slices: [slice(1, done1, undefined), slice(2, false, reds2)] };
  return /** @type {Task} */ ({ ...base, flow: { ...base.flow, design } });
};

test("a finished slice re-arms the nudge; nothing changed → null", () => {
  const first = decide({ tasks: [building(false)] });
  assert.ok(first);
  const nudged = new Map([[first.issue, first.key]]);
  assert.equal(decide({ tasks: [building(false)], nudged }), null);
  assert.equal(decide({ tasks: [building(true)], nudged })?.nudge, TEXT_84);
});

test("a new red on a slice re-arms the nudge; the same reds → null", () => {
  const first = decide({ tasks: [building(true, 1)] });
  assert.ok(first);
  const nudged = new Map([[first.issue, first.key]]);
  assert.equal(decide({ tasks: [building(true, 1)], nudged }), null);
  assert.equal(decide({ tasks: [building(true, 2)], nudged })?.nudge, TEXT_84);
});

test("a malformed slices value (an object, or non-object entries) gives a key and no throw", () => {
  const withSlices = (/** @type {unknown} */ slices) => {
    const base = flow("build");
    return /** @type {Task} */ (
      /** @type {unknown} */ ({ ...base, flow: { ...base.flow, design: { slices } } })
    );
  };
  for (const slices of [{}, "x", [null, 3, "s"], 7]) {
    const res = decide({ tasks: [withSlices(slices)] });
    assert.equal(res?.nudge, TEXT_84, JSON.stringify(slices));
    assert.equal(res?.key, decide({ tasks: [withSlices([])] })?.key, "treated as no slices");
  }
});

test("a hook whose decision throws sends nothing, reports once and does not throw", async () => {
  /** @type {string[]} */
  const pushed = [];
  /** @type {{ type: string, text: string }[]} */
  const status = [];
  const inbox = countPushes({ push: () => void pushed.push("nudge") });
  const onTurnEnd = makeTurnEnd({
    readTasks: () => [flow("build")],
    pending: { size: 0 },
    runningAgents: () => {
      throw new Error("boom");
    },
    inbox,
    busy: { value: false },
    abort: new AbortController(),
    graceMs: 0,
    send: (o) => {
      status.push(o);
    },
  });
  assert.doesNotThrow(() => {
    onTurnEnd(/** @type {SDKMessage} */ (/** @type {unknown} */ (CLEAN)));
  });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(pushed, [], "no nudge");
  assert.equal(status.length, 1, "reported once");
  assert.match(status[0]?.text ?? "", /turn-end check failed: Error: boom/);
});
