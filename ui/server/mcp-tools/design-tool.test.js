// The design tool (#113, plan row 4): op "design" and op "findings", the owner's answers written
// through the flow record, and the question gate. Handlers are called directly with a fake waitFor
// and a fake log. Every refusal is asserted as a refusal text, no screen where it must not show,
// and the tasks file byte-for-byte unchanged. GAME_DIR is a temp dir, never a real project.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-designtool-");
process.env.GAME_DIR = scratch;
const { makeDesignTool } = await import("./design-tool.js");
const { makeCallerQueue } = await import("../core/session-permissions.js");
const { DESIGN_TOOL } = await import("../core/config.js");
const store = await import("../features/tasks/tasks-store.js");
const { textOf, isError, moveTo, LINES, SLICES, atDesign, attacked, FINDINGS, say } =
  await import("./design-tool-test-support.js");
const { dispatched, toolUseExtra } = await import("./design-tool-test-support.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

const tasksFile = () => readFileSync(path.join(scratch, ".xenomoon", "tasks.json"), "utf8");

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

/** @typedef {{ ids: { design?: string, plan?: string }, failed: { kind: "design" | "plan", error: string }[] }} Published */
const PUBLISHED_OK = /** @type {Published} */ ({ ids: { design: "11", plan: "22" }, failed: [] });

/** Design tool with a scripted owner reply, captured screens, a captured log and a fake
 * publisher (never gh) that records what it was asked to write.
 * @param {unknown} [reply] @param {Published | ((input: { issue: string, flow: import("../../lib/types.js").FlowState }) => Published)} [published]
 * @param {import("../core/session-permissions.js").CallerQueue} [callers] */
function makeDesign(reply, published = PUBLISHED_OK, callers = makeCallerQueue()) {
  /** @type {{ kind: string, payload: { input: Screen, agent: string } }[]} */
  const waits = [];
  /** @type {[string, Record<string, unknown>][]} */
  const logs = [];
  /** @type {{ issue: string, flow: import("../../lib/types.js").FlowState }[]} */
  const publishes = [];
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
    callers,
    (input) => {
      publishes.push(input);
      return typeof published === "function" ? published(input) : published;
    },
  );
  let n = 0;
  /** Calls the handler the way the dispatcher does. Without `id`, as the main session: its label
   * is stored under a fresh id first. @param {Record<string, unknown>} input @param {string} [id] */
  const call = (input, id) =>
    tool.handler(
      /** @type {any} */ ({
        title: undefined,
        lines: undefined,
        slices: undefined,
        findings: undefined,
        ...input,
      }),
      id ? toolUseExtra(id) : dispatched(callers, DESIGN_TOOL, "main", `main-${++n}`),
    );
  return { call, waits, logs, publishes };
}

test("the help of the eight lines names the size of a line from the code: 3 lines, 400 characters", async () => {
  const { LIMITS } = await import("../../lib/issue-texts.js");
  const tool = makeDesignTool(
    /** @type {any} */ (null),
    /** @type {any} */ (null),
    makeCallerQueue(),
  );
  const schema = /** @type {{ lines: { unwrap: () => { description?: string } } }} */ (
    /** @type {unknown} */ (tool.inputSchema)
  );
  assert.deepEqual(LIMITS.design.line, { lines: 3, chars: 400 });
  assert.match(
    schema.lines.unwrap().description ?? "",
    /Each line is at most 3 lines, 400 characters/,
  );
});

test("the findings help names the reviewer, not Codex: the Claude reviewer can run the attack (#272)", async () => {
  const { z } = await import("zod");
  const tool = makeDesignTool(
    /** @type {any} */ (null),
    /** @type {any} */ (null),
    makeCallerQueue(),
  );
  const help = `${tool.description} ${JSON.stringify(z.toJSONSchema(z.object(tool.inputSchema)))}`;
  assert.match(help, /What the reviewer suggests, one plain sentence/);
  assert.doesNotMatch(help, /Codex suggests|the Codex design attack/);
});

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
  await moveTo(84, "triage");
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

// ---- the Design and Plan comments (#114) ----

const APPROVE_ALL = { values: { slices: { 1: "approve", 2: "approve" } } };

void test("publish: a full approval writes the comments from the saved record, saves the ids, says so in one line", async () => {
  await atDesign(84);
  const d = makeDesign(APPROVE_ALL);
  const r = await d.call(DESIGN);
  assert.ok(!isError(r), textOf(r));
  assert.equal(d.publishes.length, 1);
  assert.equal(d.publishes[0]?.issue, "84");
  assert.ok(d.publishes[0]?.flow?.design?.approvedAt, "the publisher gets the approved record");
  assert.deepEqual(flowRecord()?.published, { design: "11", plan: "22" });
  assert.match(textOf(r), /approved[\s\S]*\nDesign and Plan are on the issue\.$/);
});

void test("publish: a failed write keeps the approval and names the missing comment and the call that writes it again", async () => {
  await atDesign(84);
  const failed = /** @type {Published} */ ({
    ids: { design: "11" },
    failed: [{ kind: "plan", error: "gh failed" }],
  });
  const d = makeDesign(APPROVE_ALL, failed);
  const r = await d.call(DESIGN);
  assert.ok(!isError(r), textOf(r));
  assert.ok(flowRecord()?.design?.approvedAt, "the approval stays");
  assert.deepEqual(flowRecord()?.published, { design: "11" });
  assert.match(textOf(r), /The Design of #84 is approved/);
  assert.match(textOf(r), /Plan comment is not on the issue: gh failed/);
  assert.match(textOf(r), /\{op:"publish", issue:84\}/);
  assert.doesNotMatch(textOf(r), /Design comment is not/);
});

void test("publish: an answer that is not a full approval publishes nothing", async () => {
  await atDesign(84);
  const d = makeDesign({ values: { slices: { 1: "approve", 2: "change" } } });
  await d.call(DESIGN);
  assert.equal(d.publishes.length, 0);
  assert.equal(flowRecord()?.published, undefined);
});

void test("op publish: refused with no open flow task and with no approved Design; nothing written, no screen", async () => {
  await atDesign(84);
  const d = makeDesign();
  await assertRefused(d, { op: "publish", issue: 99 }, /#99 has no open flow task/);
  await assertRefused(d, { op: "publish", issue: 84 }, /#84 has no approved Design/);
  assert.equal(d.publishes.length, 0);
});

void test("op publish: writes again from the saved record, saves the ids, shows no screen, keeps the approval", async () => {
  await attacked(84, []);
  const approvedAt = flowRecord()?.design?.approvedAt;
  const d = makeDesign();
  const r = await d.call({ op: "publish", issue: 84 });
  assert.ok(!isError(r), textOf(r));
  assert.equal(textOf(r), "Design and Plan are on the issue.");
  assert.equal(d.waits.length, 0);
  assert.equal(d.publishes.length, 1);
  assert.deepEqual(
    d.publishes[0]?.flow?.design?.slices.map((s) => s.title),
    ["First", "Second"],
  );
  assert.equal(flowRecord()?.design?.approvedAt, approvedAt);
  assert.deepEqual(flowRecord()?.published, { design: "11", plan: "22" });
});

void test("publish: a failed Design write (Plan written) saves only the Plan id and names the Design comment", async () => {
  await atDesign(84);
  const d = makeDesign(
    APPROVE_ALL,
    /** @type {Published} */ ({ ids: { plan: "22" }, failed: [{ kind: "design", error: "boom" }] }),
  );
  const r = await d.call(DESIGN);
  assert.ok(!isError(r), textOf(r));
  assert.deepEqual(flowRecord()?.published, { plan: "22" });
  assert.match(textOf(r), /Design comment is not on the issue: boom/);
  assert.match(textOf(r), /\{op:"publish", issue:84\}/);
  assert.doesNotMatch(textOf(r), /Plan comment is not/);
});

/** Records what flow.published each publish call saw, then answers with the ok ids.
 * @param {(string | undefined)[][]} seen */
const spy =
  (seen) => (/** @type {{ flow: { published?: { design?: string, plan?: string } } }} */ i) => {
    seen.push([i.flow.published?.design, i.flow.published?.plan]);
    return PUBLISHED_OK;
  };

void test("publish: a second full approval passes the SAVED ids of both comments", async () => {
  await atDesign(84);
  /** @type {(string | undefined)[][]} */
  const seen = [];
  await makeDesign(APPROVE_ALL, spy(seen)).call(DESIGN);
  await makeDesign(APPROVE_ALL, spy(seen)).call(DESIGN);
  assert.deepEqual(seen, [
    [undefined, undefined],
    ["11", "22"],
  ]);
});

void test("publish: after the issue went back to Design (Build, Waiting for the owner, Design) and was approved again, the saved ids are still passed", async () => {
  await attacked(84, []);
  await makeDesign().call({ op: "publish", issue: 84 });
  await moveTo(84, "plan");
  await moveTo(84, "build");
  await moveTo(84, "waiting-owner");
  // The owner's answer on the wait card (the page's task_update) opens the way out (#112 R11c).
  const waitCard = store.openWaitCard(store.readTasks(), 84);
  assert.ok(waitCard);
  // The owner's pick of "Back to Design" is the move (#153).
  const pick = { op: "update", id: waitCard.id, answer: "Back to Design" };
  assert.equal(store.applyTaskOp(pick, "now", { by: "owner" }).error, undefined);
  assert.equal(flowRecord()?.at, "design");
  /** @type {(string | undefined)[][]} */
  const seen = [];
  const r = await makeDesign(APPROVE_ALL, spy(seen)).call(DESIGN);
  assert.ok(!isError(r), textOf(r));
  assert.deepEqual(seen, [["11", "22"]]);
});

void test("publish: a publisher that throws keeps the approval and says the comments are not on the issue", async () => {
  await atDesign(84);
  const d = makeDesign(APPROVE_ALL, () => {
    throw new Error("gh exploded");
  });
  const r = await d.call(DESIGN);
  assert.ok(!isError(r), textOf(r));
  assert.ok(flowRecord()?.design?.approvedAt, "the approval is saved");
  assert.equal(flowRecord()?.published, undefined);
  assert.match(tasksFile(), /approvedAt/);
  assert.match(textOf(r), /Design comment is not on the issue: gh exploded/);
  assert.match(textOf(r), /Plan comment is not on the issue: gh exploded/);
});

void test("op publish: after the issue moved on to Plan and to Build it still writes", async () => {
  await attacked(84, []);
  await moveTo(84, "plan");
  await moveTo(84, "build");
  const d = makeDesign();
  const r = await d.call({ op: "publish", issue: 84 });
  assert.ok(!isError(r), textOf(r));
  assert.equal(d.publishes.length, 1);
  assert.deepEqual(flowRecord()?.published, { design: "11", plan: "22" });
});

void test("op publish: a missing or malformed issue is refused, file unchanged, no publisher call", async () => {
  await attacked(84, []);
  const d = makeDesign();
  for (const issue of [undefined, "abc", "", 0, -3, 1.5]) {
    await assertRefused(d, { op: "publish", issue }, /./);
  }
  assert.equal(d.publishes.length, 0);
});

void test("op publish: a failed write answers with an error result naming the comment", async () => {
  await attacked(84, []);
  const d = makeDesign(
    undefined,
    /** @type {Published} */ ({
      ids: { design: "11" },
      failed: [{ kind: "plan", error: "gh failed" }],
    }),
  );
  const r = await d.call({ op: "publish", issue: 84 });
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), /Plan comment is not on the issue: gh failed/);
  assert.match(textOf(r), /\{op:"publish", issue:84\}/);
  assert.deepEqual(flowRecord()?.published, { design: "11" });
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
  await moveTo(85, "triage");
  const d = makeDesign({ cancelled: true });
  await assertRefused(d, { ...DESIGN, issue: 85 }, /./);
  assert.equal(d.logs.length, 1);
  assert.equal(logOf(d).type, "question-refused");
  assert.equal(logOf(d).toolName, "mcp__ui__design");
});

void test("size: the check measures the issue's own heading: 8000 characters pass at #1, are refused at #114", async () => {
  const { renderDesign } = await import("../../lib/issue-texts.js");
  /** @param {number} extra */
  const build = (extra) => ({
    lines: { ...LINES, ui: "x".repeat(1 + extra) },
    slices: Array.from({ length: 18 }, () => ({ title: "t", text: "y".repeat(400) })),
  });
  /** @param {ReturnType<typeof build>} d */
  const size = (d) =>
    [...renderDesign(/** @type {any} */ ({ ...d, approvedAt: "" }), { issue: 1 })].length;
  const fit = build(8000 - size(build(0)));
  assert.equal(size(fit), 8000);
  await atDesign(1);
  await atDesign(114);
  const one = makeDesign({ cancelled: true });
  await one.call({ op: "design", issue: 1, ...fit });
  assert.equal(one.waits.length, 1, "the 8000-character Design is shown at #1");
  await assertRefused(
    makeDesign(),
    { op: "design", issue: 114, ...fit },
    /rendered Design is 8002 characters long, over the limit of 8000/,
  );
});

void test("gate: a non-numeric issue is refused, no screen", async () => {
  await atDesign(84);
  await assertRefused(makeDesign(), { ...DESIGN, issue: "abc" }, /./);
});

// #111 row 1b: the screens and the gate's log line carry the label canUseTool handed over.
void test("caller: both screens and the gate log carry the caller's label; a publish takes its own", async () => {
  await attacked(84, FINDINGS);
  const callers = makeCallerQueue();
  const d = makeDesign({ cancelled: true }, PUBLISHED_OK, callers);
  callers.push(DESIGN_TOOL, "senior-analyst", "sa1");
  callers.push(DESIGN_TOOL, "main", "m1");
  callers.push(DESIGN_TOOL, "senior-analyst", "sa2");
  // A changed slice, so the re-showing over the approved Design has a screen (#292).
  await d.call({ ...DESIGN, slices: [SLICES[0], { title: "Second", text: "changed" }] }, "sa1");
  await d.call({ op: "publish", issue: 84 }, "m1");
  await d.call(FIND, "sa2");
  assert.deepEqual(
    d.waits.map((w) => [w.payload.input.screen, w.payload.agent]),
    [
      ["design", "senior-analyst"],
      ["findings", "senior-analyst"],
    ],
  );
  for (const to of [undefined, "triage"]) await moveTo(85, to);
  callers.push(DESIGN_TOOL, "senior-analyst", "sa3");
  await d.call({ ...DESIGN, issue: 85 }, "sa3");
  assert.equal(logOf(d).agent, "senior-analyst");
  assert.deepEqual(callers.pending(DESIGN_TOOL), []);
});
