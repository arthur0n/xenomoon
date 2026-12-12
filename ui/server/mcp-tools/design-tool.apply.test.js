// The design tool decides on the owner's reply BEFORE the card resolves (#132): a reply it refuses
// comes back to the page as "not applied" with its reason and the card stays open and answerable;
// a card ended by teardown goes through the receipt lifecycle. The real waitFor, applyAnswer and
// teardown of connection.js; GAME_DIR is a temp dir, never a real project.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-designapply-"));
process.env.GAME_DIR = scratch;
const { makeDesignTool } = await import("./design-tool.js");
const { makeCallerQueue } = await import("../core/session-permissions.js");
const { makeWaitFor, applyAnswer, teardown, BOOT, NOT_APPLIED } =
  await import("../core/connection.js");
const store = await import("../features/tasks/tasks-store.js");
const { answerFindings } = await import("../features/tasks/design-record.js");
const { textOf, isError, LINES, SLICES, atDesign, attacked, FINDINGS, say, dispatched } =
  await import("./design-tool-test-support.js");

/** @typedef {import("../core/connection.js").PendingHolder} PendingHolder */
/** @typedef {import("../core/connection.js").LiveSession} LiveSession */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

const tasksFile = () => readFileSync(path.join(scratch, ".xenomoon", "tasks.json"), "utf8");
const tick = () => new Promise((r) => setImmediate(r));

/** The design tool over the real waitFor of a hand-built holder; nothing goes to GitHub. */
function rig() {
  /** @type {PendingHolder} */
  const holder = { pending: new Map(), activitySeq: 0 };
  /** @type {OutMsg[]} */
  const sent = [];
  let published = 0;
  const callers = makeCallerQueue();
  const tool = makeDesignTool(
    makeWaitFor((m) => sent.push(m), holder),
    /** @type {any} */ (() => undefined),
    callers,
    () => {
      published += 1;
      return { ids: {}, failed: [] };
    },
  );
  /** Calls the tool; `settled` turns true once its result is in. @param {Record<string, unknown>} input */
  const call = (input) => {
    const state = { settled: false };
    const p = tool.handler(
      /** @type {any} */ ({ title: undefined, findings: undefined, ...input }),
      dispatched(callers, "mcp__ui__design", "main", "main-1"),
    );
    void p.then(() => (state.settled = true));
    return { p, state };
  };
  /** The owner's reply to the last card shown. @param {unknown} payload */
  const reply = (payload) =>
    applyAnswer(holder, {
      id: /** @type {number} */ (sent.at(-1)?.id),
      boot: BOOT,
      payload: /** @type {any} */ (payload),
    });
  return { holder, sent, call, reply, published: () => published };
}

const DESIGN = { op: "design", issue: 84, lines: LINES, slices: SLICES };
const FIND = { op: "findings", issue: 84, findings: FINDINGS.map((f) => say(f.id)) };
const LEAVE_ALL = { values: { findings: { F1: "leave", F2: "leave", F3: "leave", F4: "leave" } } };

test("an incomplete Design answer is not applied, with the tool's reason; the card stays open and a full answer then approves", async () => {
  await atDesign(84);
  const o = rig();
  const { p, state } = o.call(DESIGN);
  await tick();
  const id = /** @type {number} */ (o.sent.at(-1)?.id);
  const r1 = o.reply({ values: { slices: { 1: "approve" } } });
  assert.equal(r1.applied, false);
  assert.match(String(r1.reason), /Design of #84 was incomplete/);
  await tick();
  assert.ok(o.holder.pending.has(id), "the card is still open");
  assert.equal(state.settled, false, "the tool still waits for the owner");
  assert.deepEqual(o.reply({ values: { slices: { 1: "approve", 2: "approve" } } }), {
    id,
    applied: true,
  });
  const r = await p;
  assert.ok(!isError(r), textOf(r));
  assert.match(textOf(r), /The Design of #84 is approved/);
  assert.equal(o.holder.pending.has(id), false);
  assert.equal(o.published(), 1);
});

test("a findings answer after the record changed is not applied, the record stays byte-equal, the card stays open; closing it then applies", async () => {
  await attacked(84, FINDINGS);
  const o = rig();
  const { p, state } = o.call(FIND);
  await tick();
  const id = /** @type {number} */ (o.sent.at(-1)?.id);
  const change = { F1: "change", F2: "change", F3: "change", F4: "change" };
  const other = store.writeFlowRecord(84, (f) =>
    answerFindings(f, /** @type {any} */ (change), "2026-11-28T11:00:00Z"),
  );
  assert.ok("state" in other);
  const before = tasksFile();
  const r1 = o.reply(LEAVE_ALL);
  assert.equal(r1.applied, false);
  assert.match(String(r1.reason), /Design record of #84 changed while the screen was open/);
  assert.equal(tasksFile(), before);
  await tick();
  assert.ok(o.holder.pending.has(id), "the card is still open");
  assert.equal(state.settled, false);
  assert.deepEqual(o.reply({ cancelled: true }), { id, applied: true });
  const r = await p;
  assert.ok(!isError(r), textOf(r));
  assert.match(textOf(r), /closed the screen: the findings on #84 are NOT answered/);
});

test("an incomplete findings answer writes nothing and keeps the card; the complete answer is then written", async () => {
  await attacked(84, FINDINGS);
  const o = rig();
  const { p } = o.call(FIND);
  await tick();
  const id = /** @type {number} */ (o.sent.at(-1)?.id);
  const before = tasksFile();
  const r1 = o.reply({ values: { findings: { F1: "leave" } } });
  assert.equal(r1.applied, false);
  assert.match(String(r1.reason), /findings of #84 was incomplete/);
  assert.equal(tasksFile(), before);
  assert.ok(o.holder.pending.has(id));
  assert.deepEqual(o.reply(LEAVE_ALL), { id, applied: true });
  const r = await p;
  assert.ok(!isError(r), textOf(r));
  assert.match(textOf(r), /The owner answered the findings on #84/);
  assert.notEqual(tasksFile(), before);
});

test("teardown ends a Design card a refused reply left open: the tool returns 'closed the screen', a late reply is not applied, the screen ended", async () => {
  await atDesign(84);
  const o = rig();
  const { p } = o.call(DESIGN);
  await tick();
  const id = /** @type {number} */ (o.sent.at(-1)?.id);
  assert.equal(o.reply({ values: {} }).applied, false);
  const ls = /** @type {LiveSession} */ (
    /** @type {unknown} */ ({
      id: null,
      inbox: { close: () => {} },
      conn: { socket: null, buffer: [] },
      pending: o.holder.pending,
      abort: new AbortController(),
      session: {},
      endLog: () => {},
      graceTimer: null,
      done: false,
      activitySeq: 0,
    })
  );
  teardown(ls);
  const r = await p;
  assert.ok(!isError(r), textOf(r));
  assert.match(textOf(r), /closed the screen: the Design of #84 is NOT approved/);
  const late = applyAnswer(ls, {
    id,
    boot: BOOT,
    payload: { values: { slices: { 1: "approve", 2: "approve" } } },
  });
  assert.deepEqual(late, { id, applied: false, reason: NOT_APPLIED.ended });
  assert.equal(o.published(), 0);
});
