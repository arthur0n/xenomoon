// The findings screen with drops (#123 R7): op "findings" takes and shows only the KEPT findings
// (a dropped id is refused by name), lists the dropped ones with who and why, and, when every
// finding was dropped, shows the "0 kept, N dropped" screen whose OK is saved through ackNoneKept
// with the same stamp check as the answers. The owner is a fake waitFor the test releases.
// GAME_DIR is a temp dir, never a real project.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-designdrops-");
process.env.GAME_DIR = scratch;
const { makeDesignTool } = await import("./design-tool.js");
const { makeCallerQueue } = await import("../core/session-permissions.js");
const store = await import("../features/tasks/tasks-store.js");
const { findOpenFlow } = await import("../features/tasks/flow-task.js");
const { ackNoneKept, dropFinding } = await import("../features/tasks/design-record.js");
const { textOf, isError, atDesign, attacked, moveTo, FINDINGS, LINES, SLICES, say, dispatched } =
  await import("./design-tool-test-support.js");
/** The fixed findings with a title each: a drop repeats it (#214). */
const TITLED = FINDINGS.map((f) => ({ ...f, title: `title ${f.id}` }));

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

/** @type {Array<{ resolve: (v: unknown) => void }>} */
const allShown = [];
/** @type {Promise<unknown>[]} */
const allCalls = [];
afterEach(async () => {
  for (const s of allShown.splice(0)) s.resolve({ cancelled: true });
  await Promise.allSettled(allCalls.splice(0));
});

const tasksFile = () => readFileSync(path.join(scratch, ".xenomoon", "tasks.json"), "utf8");

/** @typedef {import("../../lib/types.js").FlowState} FlowState */
/** @typedef {Extract<import("../../lib/types.js").DesignScreen, { screen: "findings" }>} FindingsScreen */

/** The saved attack of the issue's open flow. @param {number} issue */
function attackOf(issue) {
  const flow = /** @type {FlowState | undefined} */ (
    findOpenFlow(store.readTasks(), String(issue))?.flow
  );
  assert.ok(flow?.attack, "a saved attack");
  return flow.attack;
}

/** Drops `ids` of #84 as the senior-analyst (the fixed findings carry no kind: tech).
 * @param {string[]} ids */
function drop(ids) {
  for (const id of ids) {
    const r = store.writeFlowRecord(84, (f) =>
      dropFinding(
        f,
        { id, by: "senior-analyst", why: `why ${id}`, findingTitle: `title ${id}` },
        "2026-12-06T10:00:00Z",
      ),
    );
    assert.ok("state" in r, "error" in r ? r.error : "");
  }
}

/** Design tool whose owner answers only when the test calls `answer(i, reply)`. */
function makeOwner() {
  /** @type {{ resolve: (v: unknown) => void, input: FindingsScreen }[]} */
  const shown = [];
  let n = 0;
  const callers = makeCallerQueue();
  const tool = makeDesignTool(
    /** @type {any} */ (
      (/** @type {string} */ _kind, /** @type {{ input: FindingsScreen }} */ opts) =>
        new Promise((resolve) => {
          shown.push({ resolve, input: opts.input });
          allShown.push({ resolve });
        })
    ),
    /** @type {any} */ (() => undefined),
    callers,
    () => ({ ids: {}, failed: [] }),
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
  /** The input of screen `i`, asserting it was shown. @param {number} i */
  const screen = (i) => {
    const s = shown[i];
    assert.ok(s, `screen ${i} shown`);
    return s.input;
  };
  return { call, shown, answer, screen };
}

/** @param {string[]} ids */
const FIND = (ids) => ({ op: "findings", issue: 84, findings: ids.map(say) });

void test("drops: a dropped id in the findings input is refused, naming who dropped it and why; no screen", async () => {
  await attacked(84, TITLED);
  drop(["F2"]);
  const o = makeOwner();
  const p = o.call(FIND(["F1", "F2", "F3", "F4"]));
  await new Promise((r) => setImmediate(r));
  assert.equal(o.shown.length, 0, "no screen"); // checked first: a shown screen would never return
  const r = await p;
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), /^findings refused: F2 was dropped by the senior-analyst \(why F2\)/);
  assert.doesNotMatch(textOf(r), /not in the saved attack/);
});

void test("drops: the screen shows only the kept findings and lists the dropped one with who and why; the answer saves the kept ones", async () => {
  await attacked(84, TITLED);
  drop(["F2"]);
  const o = makeOwner();
  const p = o.call(FIND(["F1", "F3", "F4"]));
  await new Promise((r) => setImmediate(r));
  const input = o.screen(0);
  assert.deepEqual(
    input.findings.map((f) => f.id),
    ["F1", "F3", "F4"],
  );
  assert.deepEqual(input.dropped, [{ id: "F2", by: "senior-analyst", why: "why F2" }]);
  o.answer(0, { values: { findings: { F1: "leave", F3: "leave", F4: "leave" } } });
  const r = await p;
  assert.ok(!isError(r), textOf(r));
  assert.match(textOf(r), /Left: F1, F3, F4\./);
  assert.deepEqual(Object.keys(attackOf(84).answers).sort(), ["F1", "F3", "F4"]);
});

void test("drops: a saved attack with no drops shows every finding and no dropped list, as before", async () => {
  await attacked(84, TITLED);
  const o = makeOwner();
  const p = o.call(FIND(["F1", "F2", "F3", "F4"]));
  await new Promise((r) => setImmediate(r));
  assert.equal(o.screen(0).findings.length, 4);
  assert.equal("dropped" in o.screen(0), false);
  o.answer(0, { cancelled: true });
  await p;
});

void test("drops: every finding dropped, findings [] shows the 0-kept screen; the owner's OK saves noneKeptOkAt and the issue is ready", async () => {
  await attacked(84, TITLED);
  drop(["F1", "F2", "F3", "F4"]);
  const o = makeOwner();
  const p = o.call(FIND([]));
  await new Promise((r) => setImmediate(r));
  const input = o.screen(0);
  assert.deepEqual(input.findings, []);
  assert.equal(input.dropped?.length, 4);
  o.answer(0, { values: { noneKeptOk: true } });
  const r = await p;
  assert.ok(!isError(r), textOf(r));
  assert.match(textOf(r), /OK'd "0 kept, 4 dropped" on #84\. #84 is ready: move it to Plan/);
  assert.equal(typeof attackOf(84).noneKeptOkAt, "string");
});

void test("drops: on the 0-kept screen, a closed card or a reply without the OK saves nothing", async () => {
  await attacked(84, TITLED);
  drop(["F1", "F2", "F3", "F4"]);
  const before = tasksFile();
  const o = makeOwner();
  for (const [i, reply] of /** @type {const} */ ([
    [0, { cancelled: true }],
    [1, { values: { findings: {} } }],
  ])) {
    const p = o.call(FIND([]));
    await new Promise((r) => setImmediate(r));
    o.answer(i, reply);
    const r = await p;
    if (i === 0) assert.match(textOf(r), /closed the screen[\s\S]*NOT OK'd/);
    else {
      assert.ok(isError(r), textOf(r));
      assert.match(textOf(r), /not the owner's OK: nothing was written/);
    }
    assert.equal(tasksFile(), before, "tasks file byte-for-byte unchanged");
  }
});

void test("#288: Other on the 0-kept screen and on the findings form is no OK and no answer; its time is saved and the Design must be approved again", async () => {
  for (const dropAll of [true, false]) {
    rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
    await attacked(84, TITLED);
    if (dropAll) drop(["F1", "F2", "F3", "F4"]);
    const o = makeOwner();
    const p = o.call(FIND(dropAll ? [] : ["F1", "F2", "F3", "F4"]));
    await new Promise((r) => setImmediate(r));
    o.answer(0, { values: { other: " split the screen first " } });
    const r = await p;
    assert.ok(!isError(r), textOf(r));
    assert.match(textOf(r), /answered Other on the findings of #84: Other approves nothing/);
    assert.match(textOf(r), /must be approved again\. His words are his answer: split the screen first/); // prettier-ignore
    const a = attackOf(84);
    assert.equal(typeof a.otherAt, "string");
    assert.equal(a.noneKeptOkAt, undefined, "never an OK");
    assert.deepEqual(a.answers, {}, "never an answer");
  }
});

void test("#288: Other on the Design screen approves nothing and writes nothing", async () => {
  await atDesign(84);
  const before = tasksFile();
  const o = makeOwner();
  const p = o.call({ op: "design", issue: 84, lines: LINES, slices: SLICES });
  await new Promise((r) => setImmediate(r));
  o.answer(0, { values: { other: "two slices are one", slices: { 1: "approve", 2: "approve" } } });
  const r = await p;
  assert.ok(!isError(r), textOf(r));
  assert.match(textOf(r), /NOT approved: the owner answered Other, which approves nothing\. His words are his answer: two slices are one/); // prettier-ignore
  assert.equal(tasksFile(), before, "no approval written");
});

void test("drops: the OK is stamp-checked: a record changed while the 0-kept screen was open refuses it and writes nothing", async () => {
  await attacked(84, TITLED);
  drop(["F1", "F2", "F3", "F4"]);
  const o = makeOwner();
  const p = o.call(FIND([]));
  await new Promise((r) => setImmediate(r));
  const w = store.writeFlowRecord(84, (f) => ackNoneKept(f, "2026-12-06T11:00:00Z"));
  assert.ok("state" in w);
  const between = tasksFile();
  o.answer(0, { values: { noneKeptOk: true } });
  const r = await p;
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), /changed while the screen was open/);
  assert.equal(tasksFile(), between);
  assert.equal(attackOf(84).noneKeptOkAt, "2026-12-06T11:00:00Z");
});

void test("drops: a findings call away from Design names the way back: Waiting for the owner, then Design, on the owner's word", async () => {
  await moveTo(84);
  await moveTo(84, "triage");
  await moveTo(84, "direction");
  const o = makeOwner();
  const r = await o.call(FIND([]));
  assert.ok(isError(r), textOf(r));
  assert.match(
    textOf(r),
    /from Plan or Build, move the issue to "waiting-owner" \(Waiting for the owner\), then, on the owner's word, to "design"/,
  );
});
