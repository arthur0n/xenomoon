// The design tool (#113, plan row 4): op "design" and op "findings", the owner's answers written
// through the flow record, and the question gate. Handlers are called directly with a fake waitFor
// and a fake log. Every refusal is asserted as a refusal text, no screen where it must not show,
// and the tasks file byte-for-byte unchanged. GAME_DIR is a temp dir, never a real project.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-designtool-"));
process.env.GAME_DIR = scratch;
const { makeDesignTool } = await import("./design-tool.js");
const { makeTaskTool } = await import("./task-tool.js");
const store = await import("../features/tasks/tasks-store.js");
const { approve, checkDesign, saveAttack } = await import("../features/tasks/design-record.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

/** First text block of a tool result. @param {unknown} r @returns {string} */
function textOf(r) {
  return /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";
}
/** @param {unknown} r @returns {boolean} */
function isError(r) {
  return /** @type {{ isError?: boolean }} */ (r).isError === true;
}
const tasksFile = () => readFileSync(path.join(scratch, ".xenomoon", "tasks.json"), "utf8");

/** Move an issue with the real tasks tool, asserting no refusal.
 * @param {number} issue @param {string} [to] */
async function moveTo(issue, to) {
  const t = makeTaskTool(() => undefined);
  const r = await t.handler(/** @type {any} */ ({ op: "flow", issue, to, _by: "main" }), {});
  assert.ok(!isError(r), textOf(r));
}

const LINES = {
  ui: "no change",
  api: "no change",
  server: "one function",
  db: "no change",
  external: "no change",
  deploy: "no change",
  test: "unit tests",
  notDelivered: "none",
};
const SLICES = [
  { title: "First", text: "do one" },
  { title: "Second", text: "do two" },
];

/** @typedef {{ screen: string, loss?: boolean, lines: { id: string, label: string, text: string }[],
 *   slices: { n: number, title: string, text: string }[],
 *   findings: { id: string, serious: string, original: string }[] }} Screen */

/** The first screen the owner was shown. @param {{ waits: { payload: { input: Screen, agent: string } }[] }} d */
function screenOf(d) {
  const w = d.waits[0];
  assert.ok(w, "a screen was shown");
  return w.payload;
}
/** The first log line. @param {{ logs: [string, Record<string, unknown>][] }} d */
function logOf(d) {
  const l = d.logs[0];
  assert.ok(l, "a line was logged");
  return l[1];
}

/** Design tool with a scripted owner reply, captured screens and a captured log.
 * @param {unknown} [reply] */
function makeDesign(reply) {
  /** @type {{ kind: string, payload: { input: Screen, agent: string } }[]} */
  const waits = [];
  /** @type {[string, Record<string, unknown>][]} */
  const logs = [];
  const tool = makeDesignTool(
    /** @type {any} */ (
      async (/** @type {string} */ kind, /** @type {unknown} */ payload) => {
        waits.push({ kind, payload: /** @type {any} */ (payload) });
        return reply;
      }
    ),
    /** @type {any} */ (
      (/** @type {string} */ dir, /** @type {Record<string, unknown>} */ obj) =>
        void logs.push([dir, obj])
    ),
  );
  /** @param {Record<string, unknown>} input */
  const call = (input) =>
    tool.handler(
      /** @type {any} */ ({
        title: undefined,
        lines: undefined,
        slices: undefined,
        findings: undefined,
        ...input,
      }),
      {},
    );
  return { call, waits, logs };
}

/** An issue at Design. @param {number} issue */
async function atDesign(issue) {
  await moveTo(issue);
  await moveTo(issue, "direction");
  await moveTo(issue, "contract");
  await moveTo(issue, "design");
}

/** An issue at Design with an approved Design and a saved attack.
 * @param {number} issue @param {{ id: string, severity: "P0" | "P1" | "P2" | "P3", text: string }[]} findings */
async function attacked(issue, findings) {
  await atDesign(issue);
  const checked = checkDesign({ lines: LINES, slices: SLICES });
  assert.ok(checked.design, checked.error);
  const design = checked.design;
  const a = store.writeFlowRecord(issue, (f) =>
    approve(f, design, { slices: { 1: "approve", 2: "approve" } }, "2026-11-28T10:00:00Z"),
  );
  assert.ok("state" in a, "error" in a ? a.error : "");
  const s = store.writeFlowRecord(issue, (f) =>
    saveAttack(f, /** @type {any} */ (findings), "2026-11-28T10:05:00Z"),
  );
  assert.ok("state" in s, "error" in s ? s.error : "");
}

const FINDINGS = [
  { id: "F1", severity: /** @type {const} */ ("P0"), text: "orig one" },
  { id: "F2", severity: /** @type {const} */ ("P1"), text: "orig two" },
  { id: "F3", severity: /** @type {const} */ ("P2"), text: "orig three" },
  { id: "F4", severity: /** @type {const} */ ("P3"), text: "orig four" },
];
/** @param {string} id */
const say = (id) => ({ id, wrong: `w${id}`, happens: `h${id}`, suggests: `s${id}` });
const ALL_SAID = FINDINGS.map((f) => say(f.id));
const flowRecord = () => store.readTasks().find((x) => x.kind === "flow")?.flow;

/** A refusal: error text matching `re`, no screen shown, tasks file unchanged.
 * @param {ReturnType<typeof makeDesign>} d @param {Record<string, unknown>} input @param {RegExp} re */
async function assertRefused(d, input, re) {
  const before = tasksFile();
  const r = await d.call(input);
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), re);
  assert.equal(d.waits.length, 0, "no screen may be shown");
  assert.equal(tasksFile(), before);
}

/** A reply that writes nothing: text matches `re`, file unchanged.
 * @param {Record<string, unknown>} input @param {unknown} reply @param {RegExp} re */
async function assertNotWritten(input, reply, re) {
  const d = makeDesign(reply);
  const before = tasksFile();
  const r = await d.call(input);
  assert.match(textOf(r), re);
  assert.equal(d.waits.length, 1);
  assert.equal(tasksFile(), before);
  return r;
}

const DESIGN = { op: "design", issue: 84, lines: LINES, slices: SLICES };
const FIND = { op: "findings", issue: 84, findings: ALL_SAID };

// ---- op "design" ----

void test("design: a blank line is refused with the line's label, no screen", async () => {
  await atDesign(84);
  await assertRefused(
    makeDesign(),
    { ...DESIGN, lines: { ...LINES, db: "  " } },
    /refused[\s\S]*(Database|db)/i,
  );
});

void test("design: an issue at Direction (an owner stop) is refused saying where it is, no screen", async () => {
  await moveTo(84);
  await moveTo(84, "direction");
  await assertRefused(makeDesign(), DESIGN, /"direction"/);
});

void test("design: the screen carries the eight lines in order, numbered slices, loss false for none, agent main", async () => {
  await atDesign(84);
  const d = makeDesign({ cancelled: true });
  await d.call(DESIGN);
  assert.equal(d.waits.length, 1);
  const { input, agent } = screenOf(d);
  assert.equal(agent, "main");
  assert.equal(input.screen, "design");
  assert.equal(input.loss, false);
  assert.deepEqual(
    input.lines.map((l) => l.id),
    ["ui", "api", "server", "db", "external", "deploy", "test", "notDelivered"],
  );
  for (const l of input.lines) {
    assert.equal(typeof l.label, "string");
    assert.ok(l.label.length > 0);
    assert.equal(l.text, /** @type {any} */ (LINES)[l.id]);
  }
  assert.deepEqual(
    input.slices.map((s) => [s.n, s.title, s.text]),
    [
      [1, "First", "do one"],
      [2, "Second", "do two"],
    ],
  );
});

void test("design: a Not delivered line other than none sets loss true", async () => {
  await atDesign(84);
  const d = makeDesign({ cancelled: true });
  await d.call({ ...DESIGN, lines: { ...LINES, notDelivered: "the export" } });
  assert.equal(screenOf(d).input.loss, true);
});

void test("design: a closed screen writes nothing and says NOT approved", async () => {
  await atDesign(84);
  await assertNotWritten(DESIGN, { cancelled: true }, /NOT approved/);
});

void test("design: an incomplete reply (a slice missing) writes nothing", async () => {
  await atDesign(84);
  await assertNotWritten(DESIGN, { values: { slices: { 1: "approve" } } }, /incomplete/);
  assert.equal(flowRecord()?.design, undefined);
});

void test("design: one slice answered change writes nothing and repeats the owner's words", async () => {
  await atDesign(84);
  const r = await assertNotWritten(
    DESIGN,
    { values: { slices: { 1: "approve", 2: "change" }, change: "  Split slice 2 in two!  " } },
    /NOT approved[\s\S]*slice 2/,
  );
  assert.match(textOf(r), /Split slice 2 in two!/);
  assert.equal(flowRecord()?.design, undefined);
});

void test("design: all approve writes the record and says to run the Codex design attack", async () => {
  await atDesign(84);
  const d = makeDesign({ values: { slices: { 1: "approve", 2: "approve" } } });
  const r = await d.call(DESIGN);
  assert.ok(!isError(r), textOf(r));
  assert.match(textOf(r), /approved/);
  assert.match(textOf(r), /Codex design attack/);
  const design = flowRecord()?.design;
  assert.ok(design?.approvedAt);
  assert.ok(design);
  assert.deepEqual(
    design.slices.map((s) => [s.n, s.done]),
    [
      [1, false],
      [2, false],
    ],
  );
});

// ---- op "findings" ----

void test("findings: no saved attack is refused, no screen", async () => {
  await atDesign(84);
  await assertRefused(makeDesign(), FIND, /no saved attack/);
});

void test("findings: a list that misses an id, names an unknown id, or has a blank sentence is refused naming the ids", async () => {
  await attacked(84, FINDINGS);
  const d = makeDesign();
  await assertRefused(d, { ...FIND, findings: ALL_SAID.slice(1) }, /missing: F1/);
  await assertRefused(
    d,
    { ...FIND, findings: [...ALL_SAID, say("F9")] },
    /not in the saved attack: F9/,
  );
  await assertRefused(
    d,
    { ...FIND, findings: [...ALL_SAID.slice(1), { ...say("F1"), happens: " " }] },
    /blank sentence in: F1/,
  );
});

void test("findings: the screen's serious comes from the saved severity, not the caller; original is the saved text", async () => {
  await attacked(84, FINDINGS);
  const d = makeDesign({ cancelled: true });
  const sneaky = ALL_SAID.map((f) => ({ ...f, serious: "small", severity: "P3" }));
  await d.call({ ...FIND, findings: sneaky });
  assert.equal(d.waits.length, 1);
  const { input } = screenOf(d);
  assert.equal(input.screen, "findings");
  assert.deepEqual(
    input.findings.map((f) => [f.id, f.serious, f.original]),
    [
      ["F1", "must fix", "orig one"],
      ["F2", "must fix", "orig two"],
      ["F3", "should fix", "orig three"],
      ["F4", "small", "orig four"],
    ],
  );
});

void test("findings: a closed screen writes nothing", async () => {
  await attacked(84, FINDINGS);
  await assertNotWritten(FIND, { cancelled: true }, /NOT answered/);
  assert.deepEqual(flowRecord()?.attack?.answers, {});
});

void test("findings: a complete reply writes the answers; the text ends with not ready after a change, ready when all leave", async () => {
  await attacked(84, FINDINGS);
  const mixed = { F1: "change", F2: "leave", F3: "leave", F4: "leave" };
  const d = makeDesign({ values: { findings: mixed, change: "fix F1" } });
  const r1 = await d.call(FIND);
  assert.ok(!isError(r1), textOf(r1));
  assert.equal(flowRecord()?.attack?.answers?.F1?.answer, "change");
  assert.equal(flowRecord()?.attack?.answers?.F2?.answer, "leave");
  assert.match(textOf(r1), /fix F1/);
  assert.match(textOf(r1), /#84 is not ready to leave Design: .*$/);

  const leave = { F1: "leave", F2: "leave", F3: "leave", F4: "leave" };
  const r2 = await makeDesign({ values: { findings: leave } }).call(FIND);
  assert.equal(flowRecord()?.attack?.answers?.F1?.answer, "leave");
  assert.match(textOf(r2), /#84 is ready: move it to Plan[^\n]*\)\.$/);
});

void test("findings: an attack with zero findings accepts an absent list", async () => {
  await attacked(84, []);
  const d = makeDesign({ values: {} });
  const r = await d.call({ op: "findings", issue: 84 });
  assert.ok(!isError(r), textOf(r));
  assert.equal(d.waits.length, 1);
  assert.match(textOf(r), /#84 is ready/);
});

// ---- the gate ----

void test("gate: an issue at Build is refused before any screen with one question-refused log line", async () => {
  await attacked(84, []);
  await moveTo(84, "plan");
  await moveTo(84, "build");
  const d = makeDesign({ cancelled: true });
  await assertRefused(d, DESIGN, /./);
  assert.equal(d.logs.length, 1);
  assert.equal(logOf(d).type, "question-refused");
  assert.equal(logOf(d).toolName, "mcp__ui__design");
});

void test("gate: an issue at Triage is refused before any screen with one question-refused log line", async () => {
  await moveTo(85);
  await moveTo(85, "direction");
  await moveTo(85, "triage");
  const d = makeDesign({ cancelled: true });
  await assertRefused(d, { ...DESIGN, issue: 85 }, /./);
  assert.equal(d.logs.length, 1);
  assert.equal(logOf(d).type, "question-refused");
  assert.equal(logOf(d).toolName, "mcp__ui__design");
});

void test("gate: a non-numeric issue is refused, no screen", async () => {
  await atDesign(84);
  await assertRefused(makeDesign(), { ...DESIGN, issue: "abc" }, /./);
});
