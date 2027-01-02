// The design tool's screens (#111, Codex F1 on the design): one Design or findings screen per
// issue at a time, and an answer refused, with the tasks file byte-for-byte unchanged, when the
// Design part of the flow record changed while the screen was open. The owner is a fake waitFor
// whose answer the test releases. GAME_DIR is a temp dir, never a real project.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-designscreens-");
process.env.GAME_DIR = scratch;
const { makeDesignTool } = await import("./design-tool.js");
const { makeCallerQueue } = await import("../core/session-permissions.js");
const store = await import("../features/tasks/tasks-store.js");
const { answerFindings, approve, checkDesign, saveAttack } =
  await import("../features/tasks/design-record.js");
const { textOf, isError, LINES, SLICES, atDesign, attacked, FINDINGS, say, dispatched } =
  await import("./design-tool-test-support.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

/** Every screen shown and every call made in a test, so `afterEach` can close what a failed test
 * left open: an open screen holds its issue's lock and would turn the next test red. */
/** @type {Array<{ resolve: (v: unknown) => void }>} */
const allShown = [];
/** @type {Promise<unknown>[]} */
const allCalls = [];
afterEach(async () => {
  for (const s of allShown.splice(0)) s.resolve({ cancelled: true });
  await Promise.allSettled(allCalls.splice(0));
});

const tasksFile = () => readFileSync(path.join(scratch, ".xenomoon", "tasks.json"), "utf8");

/** Design tool whose owner answers only when the test calls `answer(i, reply)` (or `fail(i)`).
 * Every screen shown is in `shown`; nothing is published to GitHub. */
function makeOwner() {
  /** @type {{ resolve: (v: unknown) => void, reject: (e: Error) => void, input: { slices: Array<{ together?: number[] }> } }[]} */
  const shown = [];
  let published = 0;
  let n = 0;
  const callers = makeCallerQueue();
  const tool = makeDesignTool(
    /** @type {any} */ (
      (
        /** @type {string} */ _kind,
        /** @type {{ input: { slices: Array<{ together?: number[] }> } }} */ opts,
      ) =>
        new Promise((resolve, reject) => {
          shown.push({ resolve, reject, input: opts.input });
          allShown.push({ resolve });
        })
    ),
    /** @type {any} */ (() => undefined),
    callers,
    () => {
      published += 1;
      return { ids: {}, failed: [] };
    },
  );
  /** @param {Record<string, unknown>} input */
  const call = (input) => {
    const p = tool.handler(
      /** @type {any} */ ({ title: undefined, findings: undefined, ...input }),
      dispatched(callers, "mcp__ui__design", "main", `main-${++n}`),
    );
    allCalls.push(p);
    return p;
  };
  /** @param {number} i @param {unknown} reply */
  const answer = (i, reply) => shown[i]?.resolve(reply);
  /** The input as the SDK hands it over: a field the schema does not know is dropped.
   * @param {Record<string, unknown>} input */
  const parse = (input) => z.object(tool.inputSchema).parse(input);
  return { call, parse, shown, answer, published: () => published };
}

const DESIGN = { op: "design", issue: 84, lines: LINES, slices: SLICES };
const FIND = { op: "findings", issue: 84, findings: FINDINGS.map((f) => say(f.id)) };
const APPROVE_ALL = { values: { slices: { 1: "approve", 2: "approve" } } };
/** Over an approved Design an unchanged rewrite shows no screen (#292): these tests show one
 * with slice 2 changed, so only slice 2 is asked. */
const CHANGED = { ...DESIGN, slices: [SLICES[0], { title: "Second", text: "do two, changed" }] };
const APPROVE_2 = { values: { slices: { 2: "approve" } } };
const LEAVE_ALL = { values: { findings: { F1: "leave", F2: "leave", F3: "leave", F4: "leave" } } };

void test("screens: while a screen of #84 waits, a second design or findings call for #84 is refused with no screen; #85 is not blocked", async () => {
  await attacked(84, FINDINGS);
  await atDesign(85);
  const o = makeOwner();
  const first = o.call(FIND);
  await new Promise((r) => setImmediate(r));
  assert.equal(o.shown.length, 1);
  for (const input of [DESIGN, FIND]) {
    const r = await o.call(input);
    assert.ok(isError(r), textOf(r));
    assert.match(textOf(r), /the findings screen of #84 is open[\s\S]*Wait for his answer/);
  }
  assert.equal(o.shown.length, 1, "no second screen of #84");
  const other = o.call({ ...DESIGN, issue: 85 });
  await new Promise((r) => setImmediate(r));
  assert.equal(o.shown.length, 2, "#85 shows its screen");
  o.answer(0, { cancelled: true });
  o.answer(1, { cancelled: true });
  await Promise.all([first, other]);
});

void test("screens: while the design screen of #84 waits, a findings call for #84 is refused and names the design screen", async () => {
  await attacked(84, FINDINGS);
  const o = makeOwner();
  const first = o.call(CHANGED);
  await new Promise((r) => setImmediate(r));
  const r = await o.call(FIND);
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), /^findings refused: the design screen of #84 is open/);
  assert.equal(o.shown.length, 1, "no second screen of #84");
  o.answer(0, { cancelled: true });
  await first;
});

void test("screens: the lock is released after a thrown error, a closed screen and an answer", async () => {
  await atDesign(84);
  const o = makeOwner();
  const thrown = o.call(DESIGN);
  await new Promise((r) => setImmediate(r));
  o.shown[0]?.reject(new Error("socket gone"));
  await assert.rejects(thrown, /socket gone/);
  const closed = o.call(DESIGN);
  await new Promise((r) => setImmediate(r));
  assert.equal(o.shown.length, 2, "a screen after the thrown error");
  o.answer(1, { cancelled: true });
  assert.match(textOf(await closed), /closed the screen/);
  const answered = o.call(DESIGN);
  await new Promise((r) => setImmediate(r));
  assert.equal(o.shown.length, 3, "a screen after the closed one");
  o.answer(2, APPROVE_ALL);
  assert.match(textOf(await answered), /is approved/);
  const again = o.call(CHANGED);
  await new Promise((r) => setImmediate(r));
  assert.equal(o.shown.length, 4, "a screen after the answered one");
  o.answer(3, { cancelled: true });
  await again;
});

void test("screens: an approval answered after a newer approval was saved is refused and the record stays byte-equal", async () => {
  await attacked(84, FINDINGS);
  const o = makeOwner();
  const pending = o.call(CHANGED);
  await new Promise((r) => setImmediate(r));
  const design = /** @type {import("../features/tasks/design-record.js").Design} */ (
    checkDesign({ lines: LINES, slices: SLICES }).design
  );
  const newer = store.writeFlowRecord(84, (f) =>
    approve(f, design, { slices: { 1: "approve", 2: "approve" } }, "2026-11-28T11:00:00Z"),
  );
  assert.ok("state" in newer);
  const before = tasksFile();
  o.answer(0, APPROVE_2);
  const r = await pending;
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), /Design record of #84 changed[\s\S]*nothing was written[\s\S]*again/);
  assert.equal(tasksFile(), before);
  assert.equal(o.published(), 0, "no comment written for a refused approval");
});

void test("screens: a findings answer after another answer was saved is refused and the record stays byte-equal", async () => {
  await attacked(84, FINDINGS);
  const o = makeOwner();
  const pending = o.call(FIND);
  await new Promise((r) => setImmediate(r));
  const change = { F1: "change", F2: "change", F3: "change", F4: "change" };
  const other = store.writeFlowRecord(84, (f) =>
    answerFindings(f, /** @type {any} */ (change), "2026-11-28T11:00:00Z"),
  );
  assert.ok("state" in other);
  const before = tasksFile();
  o.answer(0, LEAVE_ALL);
  const r = await pending;
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), /Design record of #84 changed[\s\S]*nothing was written/);
  assert.equal(tasksFile(), before);
});

void test("screens: an approval answered after a newer attack was saved is refused, the record stays byte-equal, no comment", async () => {
  await atDesign(84);
  const o = makeOwner();
  const pending = o.call(DESIGN);
  await new Promise((r) => setImmediate(r));
  const design = /** @type {import("../features/tasks/design-record.js").Design} */ (
    checkDesign({ lines: LINES, slices: SLICES }).design
  );
  const approved = store.writeFlowRecord(84, (f) =>
    approve(f, design, { slices: { 1: "approve", 2: "approve" } }, "2026-11-28T10:00:00Z"),
  );
  assert.ok("state" in approved);
  const attack = store.writeFlowRecord(84, (f) =>
    saveAttack(f, /** @type {any} */ (FINDINGS), "2026-11-28T10:05:00Z"),
  );
  assert.ok("state" in attack);
  const before = tasksFile();
  o.answer(0, APPROVE_ALL);
  const r = await pending;
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), /Design record of #84 changed[\s\S]*nothing was written/);
  assert.equal(tasksFile(), before);
  assert.equal(o.published(), 0);
});

/** The saved Design record of #84. */
const savedDesign = () =>
  store.readTasks().find((t) => String(t.flow?.issue) === "84")?.flow?.design;

void test("together: the design screen payload carries each slice's list two-way, and the approval stores it", async () => {
  await atDesign(84);
  const o = makeOwner();
  const slices = [{ ...SLICES[0], together: [2] }, SLICES[1]];
  const pending = o.call({ ...DESIGN, slices });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(
    o.shown[0]?.input.slices.map((s) => s.together),
    [[2], [1]],
  );
  o.answer(0, APPROVE_ALL);
  assert.match(textOf(await pending), /is approved/);
  assert.deepEqual(
    savedDesign()?.slices.map((s) => s.together),
    [[2], [1]],
  );
});

void test("together: a wrong list is refused before any screen, naming the slice and the field", async () => {
  await atDesign(84);
  const o = makeOwner();
  const r = await o.call({ ...DESIGN, slices: [SLICES[0], { ...SLICES[1], together: [2] }] });
  assert.ok(isError(r), textOf(r));
  assert.match(
    textOf(r),
    /^design refused: slice 2 has a wrong "together": 2 is the slice's own number/,
  );
  assert.equal(o.shown.length, 0, "no screen");
  assert.equal(savedDesign(), undefined, "nothing written");
});

void test("together: over a record saved before the field, the screen sends slices with no list and the approval writes none", async () => {
  await attacked(84, FINDINGS);
  assert.ok(
    savedDesign()?.slices.every((s) => !Object.hasOwn(s, "together")),
    "old-shape record",
  );
  const o = makeOwner();
  const pending = o.call(CHANGED);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(o.shown[0]?.input.slices, [
    { n: 1, title: "First", text: "do one", approved: true },
    { n: 2, title: "Second", text: "do two, changed" },
  ]);
  o.answer(0, APPROVE_2);
  assert.match(textOf(await pending), /is approved/);
  assert.ok(savedDesign()?.slices.every((s) => !Object.hasOwn(s, "together")));
});

/** The saved answers of the attack on #84. */
const savedAnswers = () =>
  store.readTasks().find((t) => String(t.flow?.issue) === "84")?.flow?.attack?.answers;
const findingsWith = (/** @type {Record<string, unknown>} */ over) => ({
  ...FIND,
  findings: FINDINGS.map((f) => ({ ...say(f.id), ...(f.id === "F2" ? over : {}) })),
});
const ALL_CHANGE = {
  values: { findings: { F1: "change", F2: "change", F3: "change", F4: "change" } },
};

void test("views: a finding with no view or a blank why is refused naming the ids, no screen", async () => {
  await attacked(84, FINDINGS);
  const o = makeOwner();
  const noView = await o.call(findingsWith({ view: undefined }));
  assert.ok(isError(noView), textOf(noView));
  assert.match(textOf(noView), /no view "agree" or "disagree" in: F2/);
  const blank = await o.call(findingsWith({ why: "  " }));
  assert.ok(isError(blank), textOf(blank));
  assert.match(textOf(blank), /a blank why in: F2/);
  assert.equal(o.shown.length, 0, "no screen");
});

void test("views: the screen input carries each finding's view and trimmed why", async () => {
  await attacked(84, FINDINGS);
  const o = makeOwner();
  const pending = o.call(findingsWith({ view: "disagree", why: "  nope  " }));
  await new Promise((r) => setImmediate(r));
  const input = /** @type {{ findings: { view: string, why: string }[] }} */ (
    /** @type {unknown} */ (o.shown[0]?.input)
  );
  assert.deepEqual(
    input.findings.map((f) => [f.view, f.why]),
    [
      ["agree", "yF1"],
      ["disagree", "nope"],
      ["agree", "yF3"],
      ["agree", "yF4"],
    ],
  );
  o.answer(0, { cancelled: true });
  await pending;
});

void test("views: after the owner submits, the record holds each answer with the agent's view and why", async () => {
  await attacked(84, FINDINGS);
  const o = makeOwner();
  const pending = o.call(findingsWith({ view: "disagree", why: "nope" }));
  await new Promise((r) => setImmediate(r));
  o.answer(0, LEAVE_ALL);
  await pending;
  const a = savedAnswers();
  assert.deepEqual(
    ["F1", "F2"].map((id) => [a?.[id]?.answer, a?.[id]?.view, a?.[id]?.why]),
    [
      ["leave", "agree", "yF1"],
      ["leave", "disagree", "nope"],
    ],
  );
});

void test("views: the reply names the findings answered against the view, agree+leave and disagree+change", async () => {
  await attacked(84, FINDINGS);
  const o = makeOwner();
  const leave = o.call(FIND);
  await new Promise((r) => setImmediate(r));
  o.answer(0, LEAVE_ALL);
  assert.match(textOf(await leave), / Against your view: F1, F2, F3, F4\./);
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  await attacked(84, FINDINGS);
  const change = o.call({
    ...FIND,
    findings: FINDINGS.map((f) => ({ ...say(f.id), view: "disagree" })),
  });
  await new Promise((r) => setImmediate(r));
  o.answer(1, ALL_CHANGE);
  assert.match(textOf(await change), / Against your view: F1, F2, F3, F4\./);
});

void test("views: the reply has no Against line when every answer matches the view", async () => {
  await attacked(84, FINDINGS);
  const o = makeOwner();
  const pending = o.call(findingsWith({ view: "disagree" }));
  await new Promise((r) => setImmediate(r));
  o.answer(0, { values: { findings: { F1: "change", F2: "leave", F3: "change", F4: "change" } } });
  const text = textOf(await pending);
  assert.match(text, /The owner answered the findings on #84/);
  assert.doesNotMatch(text, /Against your view/);
});

void test("findings (#350): a suggestion without a good upside and downside is refused by the finding's id, no screen; with both the screen carries them", async () => {
  await attacked(84, FINDINGS);
  const o = makeOwner();
  const [first, ...rest] = FIND.findings;
  const cases = /** @type {[Record<string, unknown>, RegExp][]} */ ([
    [{ upside: undefined }, /the suggestion of F1 has no "upside"[;.]/],
    [{ downside: " " }, /the suggestion of F1 has no "downside"[;.]/],
    [{ upside: "u".repeat(141) }, /F1 has 141 characters in "upside" \(at most 140\)/],
    [{ downside: "N/A." }, /F1 has only "N\/A\." as "downside"/],
    [{ upside: "Same.", downside: "same." }, /F1 has the same text as "upside" and "downside"/],
  ]);
  for (const [over, part] of cases) {
    const refused = o.call({ ...FIND, findings: [{ ...first, ...over }, ...rest] });
    await new Promise((r) => setImmediate(r));
    assert.equal(o.shown.length, 0, `no screen: ${String(part)}`);
    const r = await refused;
    assert.ok(isError(r), String(part));
    assert.match(textOf(r), /^findings refused: the suggestion of F1/);
    assert.match(textOf(r), part);
  }
  const pending = o.call(o.parse({ ...FIND, findings: [{ ...first, upside: " uF1 " }, ...rest] }));
  await new Promise((r) => setImmediate(r));
  const sent = /** @type {{ findings: { upside: string, downside: string }[] }} */ (/** @type {unknown} */ (o.shown[0]?.input)); // prettier-ignore
  assert.deepEqual(
    sent.findings.map((f) => [f.upside, f.downside]),
    FINDINGS.map((f) => [`u${f.id}`, `d${f.id}`]),
  );
  o.answer(0, { cancelled: true });
  await pending;
});
