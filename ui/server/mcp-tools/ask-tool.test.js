// The question gate on mcp__ui__ask and mcp__ui__form: a question that names an issue is refused
// while that issue is not at an owner stop. Same pattern as task-tool.test.js: GAME_DIR is one temp
// project set before the dynamic imports (the task store reads it at import), tools are built with
// fakes and their handlers called directly. No SDK session, no child process.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

/** @typedef {{ input: { fields: { id: string }[], issue?: number }, agent: string }} WaitPayload */

const scratch = testTempDir("xeno-asktool-");
process.env.GAME_DIR = scratch;
const { makeAskTool } = await import("./ask-tool.js");
const { boardCardsOf } = await import("./chat-cards.fixture.js");
const { makeFormTool } = await import("./form-tool.js");
const { makeCallerQueue, UNKNOWN_CALLER } = await import("../core/session-permissions.js");
const { dispatched, toolUseExtra } = await import("./design-tool-test-support.js");
const { makeTaskTool } = await import("./task-tool.js");
const store = await import("../features/tasks/tasks-store.js");
const ways = await import("../../lib/ways-of-working.js");
const { ASK_WHY, asked, meant } = await import("../features/tasks/question-test-support.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  rmSync(path.join(scratch, ".issuekit.json"), { force: true });
});

/** First text block of a tool result. @param {unknown} r @returns {string} */
function textOf(r) {
  return /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";
}

/** @param {unknown} r @returns {boolean} */
function isError(r) {
  return /** @type {{ isError?: boolean }} */ (r).isError === true;
}

/** Put an issue at a flow step through the real tasks tool.
 * @param {number} issue @param {"design" | undefined} to */
async function placeIssue(issue, to) {
  const t = makeTaskTool(() => {});
  const input = { op: "flow", issue, to };
  const r = await t.handler(/** @type {any} */ (input), {});
  assert.ok(!isError(r), textOf(r));
}

/** Ask tool with captured send and log. */
function makeAsk() {
  /** @type {unknown[]} */
  const sent = [];
  /** @type {[string, Record<string, unknown>][]} */
  const logs = [];
  const tool = makeAskTool(
    (m) => void sent.push(m),
    /** @type {any} */ (
      (/** @type {string} */ dir, /** @type {Record<string, unknown>} */ obj) =>
        void logs.push([dir, obj])
    ),
  );
  /** @param {Record<string, unknown>} over */
  const call = (over) =>
    tool.handler(
      /** @type {any} */ ({
        question: "Which colour?",
        why: ASK_WHY,
        recommendation: "blue",
        defaultAction: undefined,
        options: undefined,
        issue: undefined,
        _by: undefined,
        ...over,
      }),
      {},
    );
  return { call, sent, logs };
}

/** Form tool with a fake waitFor, an agent queue and a captured log.
 * @param {import("../core/session-permissions.js").CallerQueue} queue */
function makeForm(queue) {
  /** @type {{ kind: string, payload: WaitPayload }[]} */
  const waits = [];
  /** @type {[string, Record<string, unknown>][]} */
  const logs = [];
  const tool = makeFormTool(
    /** @type {any} */ (
      async (/** @type {string} */ kind, /** @type {WaitPayload} */ payload) => {
        waits.push({ kind, payload });
        return { values: { colour: "blue" } };
      }
    ),
    queue,
    /** @type {any} */ (
      (/** @type {string} */ dir, /** @type {Record<string, unknown>} */ obj) =>
        void logs.push([dir, obj])
    ),
  );
  /** @param {Record<string, unknown>} over @param {unknown} [extra] the MCP request extra */
  const call = (over, extra = {}) =>
    tool.handler(
      /** @type {any} */ ({
        title: "Pick a colour",
        description: "The theme needs its colour next.",
        fields: [{ id: "colour", label: "Colour", type: "text" }],
        submitLabel: undefined,
        issue: undefined,
        ...over,
      }),
      extra,
    );
  return { call, waits, logs };
}

/** Tasks on the board whose title mentions the question text. @param {string} needle */
function filed(needle) {
  return store.readTasks().filter((t) => t.title.includes(needle));
}

test("refused ask: error result, nothing filed or sent, one log line", async () => {
  await placeIssue(84, undefined);
  const { call, sent, logs } = makeAsk();
  const r = await call({ issue: 84, question: "Which colour for #84?" });
  assert.equal(isError(r), true);
  assert.match(textOf(r), /^question refused:/);
  assert.equal(filed("Which colour for #84?").length, 0);
  assert.deepEqual(sent, []);
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0]?.[1], {
    type: "question-refused",
    toolName: "mcp__ui__ask",
    agent: "background",
    issue: "84",
    at: "screening",
    question: "Which colour for #84?",
  });
});

test("refused ask: the logged question is cut to 300 characters", async () => {
  await placeIssue(84, undefined);
  const { call, logs } = makeAsk();
  await call({ issue: 84, question: "q".repeat(500) });
  assert.equal(/** @type {string} */ (logs[0]?.[1].question ?? "").length, 300);
});

test("refused ask: the agent label is _by when given, background when not", async () => {
  await placeIssue(84, undefined);
  const { call, logs } = makeAsk();
  await call({ issue: 84, _by: "builder" });
  await call({ issue: 84 });
  assert.equal(logs[0]?.[1].agent, "builder");
  assert.equal(logs[1]?.[1].agent, "background");
});

test("allowed ask (issue at an owner stop): filed and sent, no log, no error", async () => {
  await placeIssue(85, "design");
  const { call, sent, logs } = makeAsk();
  const r = await call({ issue: 85, question: "Allowed question?" });
  assert.equal(isError(r), false);
  assert.equal(filed("Allowed question?").length, 1);
  assert.equal(sent.length, 1);
  assert.deepEqual(logs, []);
});

test("ask with no issue, or an issue with no flow task: filed as before", async () => {
  const { call, sent, logs } = makeAsk();
  const a = await call({ question: "No issue?" });
  const b = await call({ issue: 99, question: "Unknown issue?" });
  assert.equal(isError(a), false);
  assert.equal(isError(b), false);
  assert.equal(filed("No issue?").length, 1);
  assert.equal(filed("Unknown issue?").length, 1);
  assert.equal(sent.length, 2);
  assert.deepEqual(logs, []);
});

test("refused form: error result, waitFor never called, queue entry consumed, one log line", async () => {
  await placeIssue(84, undefined);
  const queue = makeCallerQueue();
  const { call, waits, logs } = makeForm(queue);
  const r = await call({ issue: 84 }, dispatched(queue, "mcp__ui__form", "designer", "tu-d"));
  assert.equal(isError(r), true);
  assert.match(textOf(r), /^question refused:/);
  assert.equal(waits.length, 0);
  assert.deepEqual(queue.pending("mcp__ui__form"), []);
  assert.equal(logs.length, 1);
  assert.deepEqual(logs[0]?.[1], {
    type: "question-refused",
    toolName: "mcp__ui__form",
    agent: "designer",
    issue: "84",
    at: "screening",
    question: "Pick a colour",
  });
});

test("allowed form: waitFor called once with the gate's issue (#211), no field added (#288: the card has Other), reply returned", async () => {
  await placeIssue(85, "design");
  for (const issue of [85, undefined]) {
    const queue = makeCallerQueue();
    const { call, waits, logs } = makeForm(queue);
    const r = await call({ issue }, dispatched(queue, "mcp__ui__form", "main", "tu-main"));
    assert.equal(isError(r), false);
    assert.equal(waits.length, 1);
    const w = waits[0];
    assert.ok(w);
    assert.equal(w.kind, "form");
    assert.equal(w.payload.input.issue, 85);
    assert.equal(w.payload.agent, "main");
    assert.equal(
      w.payload.input.fields.some(
        (/** @type {{ id: string }} */ f) => f.id === "additional_feedback",
      ),
      false,
    );
    assert.deepEqual(JSON.parse(textOf(r)), { colour: "blue" });
    assert.deepEqual(logs, []);
  }
});

test("non-numeric issue: refused, log carries the raw value and no `at`", async () => {
  const { call, sent, logs } = makeAsk();
  const r = await call({ issue: "abc", question: "Bad issue?" });
  assert.equal(isError(r), true);
  assert.match(textOf(r), /^question refused:/);
  assert.equal(filed("Bad issue?").length, 0);
  assert.deepEqual(sent, []);
  assert.equal(logs.length, 1);
  assert.equal(logs[0]?.[1].issue, "abc");
  assert.equal("at" in (logs[0]?.[1] ?? {}), false);
});

test("refused ask: a long non-numeric issue is logged as its first 40 characters", async () => {
  const long = "x".repeat(10) + "0123456789".repeat(19);
  assert.equal(long.length, 200);
  const { call, logs } = makeAsk();
  const r = await call({ issue: long, question: "Long issue?" });
  assert.equal(isError(r), true);
  assert.equal(logs.length, 1);
  assert.equal(logs[0]?.[1].issue, long.slice(0, 40));
  assert.equal(String(logs[0]?.[1].issue).length, 40);
});

// Codex finding 2, the form side: the handler takes the label stored under its own tool_use id
// (extra._meta claudecode/toolUseId), never an older label a call that never ran left behind.
test("form: the screen carries the label of its own tool_use id, a leftover stays untaken", async () => {
  const queue = makeCallerQueue();
  queue.push("mcp__ui__form", "designer", "tu-left-over");
  queue.push("mcp__ui__form", "developer", "tu-form");
  const { call, waits } = makeForm(queue);
  await call({}, toolUseExtra("tu-form"));
  assert.equal(waits[0]?.payload.agent, "developer");
  assert.deepEqual(queue.pending("mcp__ui__form"), ["designer"]);
});

// Codex re-check finding 1: no positional fallback. A request without a tool_use id, and an id with
// no stored label, both show UNKNOWN_CALLER; the stored label of another call is never taken.
test("form: no tool_use id, or an id with no label, shows unknown and takes no other label", async () => {
  const queue = makeCallerQueue();
  queue.push("mcp__ui__form", "designer", "tu-stale");
  const { call, waits } = makeForm(queue);
  await call({}, {});
  await call({}, toolUseExtra("tu-never-stored"));
  assert.deepEqual(
    waits.map((w) => w.payload.agent),
    [UNKNOWN_CALLER, UNKNOWN_CALLER],
  );
  assert.deepEqual(queue.pending("mcp__ui__form"), ["designer"]);
});

// #124 row 10: a preset question keeps `kind: "question"` and carries preset, repo and issue; a
// free question carries none. Options may be `{ label, meaning }`, clamped on both store paths.
test("store: a preset question keeps its fields beside kind question; a free one has none", () => {
  const now = "2026-12-04T00:00:00.000Z";
  store.addQuestion(asked({ question: "How far?", now, preset: { preset: "how-far", repo: "acme/app", issue: 7 } })); // prettier-ignore
  store.addQuestion(asked({ question: "Free?", options: meant(["a"]), now }));
  const [preset, free] = store.readTasks();
  assert.equal(preset?.kind, "question");
  assert.deepEqual([preset?.preset, preset?.repo, preset?.issue], ["how-far", "acme/app", 7]);
  assert.equal(free?.kind, "question");
  assert.deepEqual([free?.preset, free?.repo, free?.issue], [undefined, undefined, undefined]);
});

test("store: a same-title preset question for another issue is a new task, the same one coalesces", () => {
  const now = "2026-12-04T00:00:00.000Z";
  const p = { preset: /** @type {const} */ ("how-far"), repo: "acme/app", issue: 7 };
  store.addQuestion(asked({ question: "How far?", now, preset: p }));
  store.addQuestion(asked({ question: "How far?", now, preset: { ...p, issue: 8 } }));
  store.addQuestion(asked({ question: "How far?", now, preset: p }));
  assert.deepEqual(
    store.readTasks().map((t) => t.issue),
    [7, 8],
  );
});

// A meaning over its limit is refused, never cut (#230, tasks-store.question.limits.test.js): here
// each meaning fits, and the count and the labels are clamped.
test("store: object options are clamped on a new question and on a coalesced refresh", () => {
  const now = "2026-12-04T00:00:00.000Z";
  const opts = Array.from({ length: 10 }, (_, i) => ({
    label: `${i}`.padEnd(200, "x"),
    meaning: "m".repeat(300),
  }));
  store.addQuestion(asked({ question: "Pick?", options: opts, now }));
  const fresh = store.readTasks()[0]?.options ?? [];
  store.addQuestion(asked({ question: "Pick?", options: [...opts, ...meant(["plain"])].slice(-3), now })); // prettier-ignore
  const refreshed = store.readTasks()[0]?.options ?? [];
  assert.equal(fresh.length, 8);
  assert.deepEqual(fresh[0], { label: "0".padEnd(120, "x"), meaning: "m".repeat(300) });
  assert.deepEqual(refreshed, [
    { label: "8".padEnd(120, "x"), meaning: "m".repeat(300) },
    { label: "9".padEnd(120, "x"), meaning: "m".repeat(300) },
    ...meant(["plain"]),
  ]);
});

// #124 row 10b: preset kinds. The tool builds question and options; the agent passes kind + issue.
/** A preset call: no agent-written question or recommendation. @param {Record<string, unknown>} over */
const preset = (over) => ({
  question: undefined,
  why: undefined,
  recommendation: undefined,
  ...over,
});

/** Bind the scratch project to a repo through `.issuekit.json`. */
function bindRepo() {
  writeFileSync(path.join(scratch, ".issuekit.json"), JSON.stringify({ repo: "acme/app" }));
}

/** The only question task on the board. */
function onlyQuestion() {
  const qs = store.readTasks().filter((t) => t.kind === "question");
  assert.equal(qs.length, 1);
  return /** @type {import("../../lib/types.js").Task} */ (qs[0]);
}

const BLOCKS = [
  { way: "push-to-main", main: "main", goLive: "none" },
  { way: "pr-into-main", main: "main", goLive: "ci" },
  { way: "pr-into-develop", main: "main", develop: "dev", goLive: "ci" },
];

test("how-far: options and meanings come from the recorded way, repo from .issuekit.json", async () => {
  bindRepo();
  for (const block of BLOCKS) {
    rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
    assert.ok(ways.writeWaysOfWorking(scratch, block));
    const { call, sent } = makeAsk();
    const r = await call(preset({ kind: "how-far", issue: 7 }));
    assert.equal(isError(r), false, textOf(r));
    const t = onlyQuestion();
    const want = ways.howFarOptions(ways.parseWaysOfWorking(block));
    assert.deepEqual(
      t.options,
      want.map(({ label, meaning }) => ({ label, meaning })),
    );
    assert.equal(t.title, "How far does #7 go?");
    assert.doesNotMatch(t.title, /recommend/);
    assert.deepEqual([t.preset, t.repo, t.issue], ["how-far", "acme/app", 7]);
    // No flow in progress: the board record is also shown in the chat as a card (#151 row 10),
    // placed by the board message's "board" entry (#176).
    assert.deepEqual(
      sent.map((m) => /** @type {{ type: string }} */ (m).type),
      ["tasks"],
    );
    assert.deepEqual(boardCardsOf(sent).map((c) => c.taskId), [t.id]); // prettier-ignore
  }
});

test("preset kinds: agent-written question, options, recommendation or defaultAction are refused", async () => {
  bindRepo();
  const written = {
    question: "Q?",
    options: ["a"],
    recommendation: "a",
    defaultAction: "a",
  };
  for (const kind of ["how-far", "way", "go-live"]) {
    for (const [k, v] of Object.entries(written)) {
      const { call, sent } = makeAsk();
      const r = await call(preset({ kind, issue: 7, [k]: v }));
      assert.equal(isError(r), true, `${kind} ${k}`);
      assert.match(textOf(r), new RegExp(`drop ${k} and call with kind \\+ issue only`));
      assert.deepEqual(sent, []);
    }
  }
  assert.equal(store.readTasks().length, 0);
});

test("how-far: no issue, or a non-positive issue, is refused and nothing is filed", async () => {
  bindRepo();
  const { call, sent } = makeAsk();
  for (const issue of [undefined, 0, "abc"]) {
    const r = await call(preset({ kind: "how-far", issue }));
    assert.equal(isError(r), true);
    assert.match(textOf(r), /needs the issue number/);
  }
  assert.deepEqual(sent, []);
  assert.equal(store.readTasks().length, 0);
});

test("how-far: an x#N outside a multi-repo project is refused with the resolver's reason (#265)", async () => {
  bindRepo();
  const { call, sent } = makeAsk();
  const r = await call(preset({ kind: "how-far", issue: "x#7" }));
  assert.match(
    textOf(r),
    /^ask refused: issue "x#7" names a repo, and this project is not a multi-repo project/,
  );
  assert.deepEqual(sent, []);
});

test("how-far: no project repo needs an explicit repo; an invalid repo is refused", async () => {
  const { call } = makeAsk();
  const none = await call(preset({ kind: "how-far", issue: 7 }));
  assert.equal(isError(none), true);
  assert.match(textOf(none), /pass repo: "owner\/name"/);
  const bad = await call(preset({ kind: "how-far", issue: 7, repo: "not a repo" }));
  assert.equal(isError(bad), true);
  assert.match(textOf(bad), /is not owner\/name/);
  assert.equal(store.readTasks().length, 0);
  const ok = await call(preset({ kind: "how-far", issue: 7, repo: "acme/other" }));
  assert.equal(isError(ok), false, textOf(ok));
  assert.equal(onlyQuestion().repo, "acme/other");
});

test("how-far: the explicit repo wins over .issuekit.json", async () => {
  bindRepo();
  const { call } = makeAsk();
  await call(preset({ kind: "how-far", issue: 7, repo: "acme/other" }));
  assert.equal(onlyQuestion().repo, "acme/other");
});

test("way: built from SETUP_QUESTIONS when the project has no block (go-live waits its turn: ask-tool.setup.test.js)", async () => {
  bindRepo();
  for (const kind of /** @type {const} */ (["way"])) {
    rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
    const { call } = makeAsk();
    const r = await call(preset({ kind }));
    assert.equal(isError(r), false, textOf(r));
    const t = onlyQuestion();
    const q = ways.SETUP_QUESTIONS[kind];
    assert.equal(t.title, q.question);
    assert.deepEqual(
      t.options,
      q.options.map(({ label, meaning }) => ({ label, meaning })),
    );
    assert.deepEqual([t.preset, t.repo, t.issue], [kind, "acme/app", undefined]);
  }
});

test("way and go-live: refused once the block is recorded, naming what is recorded", async () => {
  assert.ok(ways.writeWaysOfWorking(scratch, BLOCKS[2]));
  const { call, sent } = makeAsk();
  for (const kind of ["way", "go-live"]) {
    const r = await call(preset({ kind }));
    assert.equal(isError(r), true);
    assert.match(
      textOf(r),
      /already recorded: pr-into-develop, main `main`, develop `dev`, go live ci/,
    );
  }
  assert.deepEqual(sent, []);
  assert.equal(store.readTasks().filter((t) => t.kind === "question").length, 0);
});

test("how-far: the owner-stop gate applies; refused off a stop, filed at one", async () => {
  // Placed before the repo is bound: a first placement in a project with a GitHub repo reads the
  // issue's state on GitHub (#232), and this test reaches no network.
  await placeIssue(84, undefined);
  await placeIssue(85, "design");
  bindRepo();
  const { call, logs } = makeAsk();
  const off = await call(preset({ kind: "how-far", issue: 84 }));
  assert.equal(isError(off), true);
  assert.match(textOf(off), /^question refused:/);
  assert.equal(logs[0]?.[1].question, "How far does #84 go?");
  const at = await call(preset({ kind: "how-far", issue: 85 }));
  assert.equal(isError(at), false, textOf(at));
  assert.equal(onlyQuestion().issue, 85);
});

test("free question: unchanged with a recommendation, refused without one or without a question", async () => {
  const { call } = makeAsk();
  const r = await call({ question: "Free?", options: meant(["a", "b"]), defaultAction: "a" });
  assert.equal(isError(r), false);
  const t = onlyQuestion();
  assert.equal(t.title, "Free?\n→ recommend: blue (proceeding with: a)");
  assert.deepEqual(t.options, meant(["a", "b"]));
  assert.equal(t.why, ASK_WHY);
  assert.equal(t.preset, undefined);
  for (const over of [{ recommendation: undefined }, { question: undefined }]) {
    const bad = await call({ question: "Other?", ...over });
    assert.equal(isError(bad), true);
    assert.match(textOf(bad), /needs question and recommendation/);
  }
});

// #230: a free question without its why, or with an option that has no meaning, is refused by the
// one card check; the refusal names the missing part and nothing is filed or sent.
test("free question: no why, or an option without a meaning, is refused naming the part; nothing filed", async () => {
  const cases = [
    { over: { why: undefined }, part: /no "why"/ },
    { over: { why: "  " }, part: /no "why"/ },
    { over: { options: ["a"] }, part: /no a "meaning" .* for "a"/ },
    {
      over: { options: [{ label: "a", meaning: "Picks a." }, { label: "b" }] },
      part: /for "b"$|for "b"\./,
    },
  ];
  for (const { over, part } of cases) {
    const { call, sent } = makeAsk();
    const r = await call({ question: "Refused?", ...over });
    assert.equal(isError(r), true, JSON.stringify(over));
    assert.match(textOf(r), /^ask refused: card refused:/);
    assert.match(textOf(r), part);
    assert.deepEqual(sent, []);
  }
  assert.equal(store.readTasks().length, 0);
});

test("store: addQuestion refuses a question without why or option meanings and writes nothing", () => {
  const now = "2026-12-04T00:00:00.000Z";
  const noWhy = store.addQuestion({ question: "No why?", agent: "main", now });
  assert.match(noWhy.refusal ?? "", /no "why"/);
  const bare = store.addQuestion(asked({ question: "Bare?", options: ["x"], now }));
  assert.match(bare.refusal ?? "", /"meaning" .* for "x"/);
  assert.deepEqual(store.readTasks(), []);
  const ok = store.addQuestion(asked({ question: "Fine?", options: meant(["x"]), now }));
  assert.equal(ok.refusal, undefined);
  assert.equal(store.readTasks()[0]?.why, ASK_WHY);
});

test("preset kinds: an agent-written why is refused; the tool writes its own", async () => {
  bindRepo();
  const { call } = makeAsk();
  const r = await call(preset({ kind: "how-far", issue: 7, why: "mine" }));
  assert.equal(isError(r), true);
  assert.match(textOf(r), /drop why and call with kind \+ issue only/);
  assert.equal(store.readTasks().length, 0);
});

test("every tool-built card passes the card check: how-far for each way, and each setup kind", async () => {
  bindRepo();
  const { contextRefusal } = await import("../../lib/card-context.js");
  for (const block of BLOCKS) {
    rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
    assert.ok(ways.writeWaysOfWorking(scratch, block));
    const r = await makeAsk().call(preset({ kind: "how-far", issue: 7 }));
    assert.equal(isError(r), false, textOf(r));
    const t = onlyQuestion();
    assert.equal(t.why, ways.HOW_FAR_WHY);
    assert.equal(contextRefusal({ about: t.title, why: t.why, options: t.options }), undefined);
  }
  for (const [kind, q] of Object.entries(ways.SETUP_QUESTIONS)) {
    assert.equal(contextRefusal({ about: q.question, why: q.why, options: q.options }), undefined, kind); // prettier-ignore
  }
  const names = { main: "main", develop: "dev" };
  for (const kind of ways.SETUP_ORDER) {
    const q = ways.setupQuestion(kind, {}, names, "staging");
    assert.equal(contextRefusal({ about: q.question, why: q.why, options: q.options }), undefined, kind); // prettier-ignore
  }
  for (const block of BLOCKS) {
    const opts = ways.howFarOptions(ways.parseWaysOfWorking(block));
    assert.equal(contextRefusal({ about: "How far?", why: ways.HOW_FAR_WHY, options: opts }), undefined); // prettier-ignore
  }
});
