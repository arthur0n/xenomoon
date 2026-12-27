// The design tool's "decisions to keep" (#76): the input field and its description, a refusal of
// the part reaching the caller, and the approval storing exactly the approved list on the flow
// task. The real waitFor and applyAnswer of connection.js; GAME_DIR is a temp dir.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-designkeep-");
process.env.GAME_DIR = scratch;
const { makeDesignTool } = await import("./design-tool.js");
const { KEEP_SCHEMA } = await import("./design-tool.keep.js");
const { makeCallerQueue } = await import("../core/session-permissions.js");
const { makeWaitFor, applyAnswer, BOOT } = await import("../core/connection.js");
const { readTasks, writeFlowRecord, writeTasks, ownerMove } =
  await import("../features/tasks/tasks-store.js");
const { findOpenFlow } = await import("../features/tasks/flow-task.js");
const { saveAttack } = await import("../features/tasks/design-record.js");
const { landInternal } = await import("../features/library/land.js");
const { textOf, isError, LINES, SLICES, atDesign, dispatched, moveTo } =
  await import("./design-tool-test-support.js");

/** @typedef {import("../core/connection.js").PendingHolder} PendingHolder */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

const { designRule } = await import("./design-tool.rules.js");

const tick = () => new Promise((r) => setImmediate(r));
const A = { sentence: "Records are one file each", why: "a diff names it", audience: "client" };
const B = { sentence: "The key stays local", why: "it is a secret", audience: "internal" };

/** The design tool over the real waitFor of a hand-built holder; nothing goes to GitHub.
 * @param {import("./design-tool.keep.js").LandKeep} [landKeep] */
function rig(landKeep) {
  /** @type {PendingHolder} */
  const holder = { pending: new Map(), activitySeq: 0 };
  /** @type {OutMsg[]} */
  const sent = [];
  const callers = makeCallerQueue();
  const tool = makeDesignTool(
    makeWaitFor((m) => sent.push(m), holder),
    /** @type {any} */ (() => undefined),
    callers,
    () => ({ ids: {}, failed: [] }),
    undefined,
    landKeep,
  );
  /** @param {Record<string, unknown>} input */
  const call = (input) =>
    tool.handler(
      /** @type {any} */ ({ op: "design", issue: 84, lines: LINES, slices: SLICES, ...input }),
      dispatched(callers, "mcp__ui__design", "main", "main-1"),
    );
  /** Shows the Design with `input`, approves what the screen asks (#292: over an approved Design
   * only the changed parts; nothing when no screen is shown), returns the tool's result.
   * @param {Record<string, unknown>} input */
  const approved = async (input) => {
    const before = sent.length;
    const p = call(input);
    await tick();
    const msg = /** @type {{ id: number, input: Parameters<typeof designRule>[0] } | undefined} */ (sent.length > before ? sent.at(-1) : undefined); // prettier-ignore
    if (msg) {
      const payload = designRule(msg.input).reply;
      assert.equal(applyAnswer(holder, { id: msg.id, boot: BOOT, payload }).applied, true);
    }
    const r = await p;
    assert.ok(!isError(r), textOf(r));
    return r;
  };
  /** Shows the Design with `input` and answers `values`; returns the tool's result.
   * @param {Record<string, unknown>} input @param {Record<string, unknown>} values */
  const answered = async (input, values) => {
    const p = call(input);
    await tick();
    const id = /** @type {number} */ (sent.at(-1)?.id);
    applyAnswer(holder, { id, boot: BOOT, payload: { values } });
    return p;
  };
  return { tool, sent, call, approved, answered };
}

/** The design stored on the open flow task of #84. */
const stored = () => findOpenFlow(readTasks(), "84")?.flow?.design;

test("the input schema takes keep, and the description says what the part is for", () => {
  const { tool } = rig();
  const schema = KEEP_SCHEMA;
  assert.equal(tool.inputSchema.keep, schema, "the tool's input field is the keep schema");
  assert.ok(schema.safeParse([A, { ...B, title: "Local key" }]).success);
  assert.equal(schema.safeParse([{ ...A, audience: "public" }]).success, false);
  assert.match(tool.description, /few decisions that stay true after this change/);
  assert.match(tool.description, /eight lines and the slices stay temporary/);
});

test("a keep entry checkDesign refuses comes back as a design refusal, and no screen is shown", async () => {
  await atDesign(84);
  const o = rig();
  const p = o.call({ keep: [{ ...A, why: " " }] });
  await tick();
  assert.equal(o.sent.length, 0, "no screen is shown");
  const r = await p;
  assert.ok(isError(r));
  assert.match(textOf(r), /^design refused: decision to keep 1 has no why/);
});

test("a Design that fits alone but not with its keep block is refused with the whole-Design limit", async () => {
  await atDesign(84);
  const o = rig();
  const slices = Array.from({ length: 28 }, (_, i) => ({ title: `s${i}`, text: "x" }));
  const p = o.call({ slices, keep: [A] });
  await tick();
  assert.equal(o.sent.length, 0, "no screen is shown");
  const r = await p;
  assert.ok(isError(r));
  assert.match(
    textOf(r),
    /^design refused: the rendered Design is 41 lines long.*decisions to keep/,
  );
});

test("the design screen sent to the page carries keep, and leaves it out when there is none", async () => {
  await atDesign(84);
  const o = rig();
  await o.approved({ keep: [A, B] });
  await o.approved({ keep: [] });
  const screens = o.sent
    .filter((m) => m.type === "design")
    .map((m) => /** @type {{ input?: { keep?: unknown } }} */ (m).input);
  assert.deepEqual(screens[0]?.keep, [A, B]);
  assert.ok(screens[1] && !Object.hasOwn(screens[1], "keep"), "no keep field without keep");
});

test("the approval stores exactly the approved keep list on the flow task's design", async () => {
  await atDesign(84);
  await rig().approved({ keep: [A, B] });
  assert.deepEqual(stored()?.keep, [A, B]);
});

test("a later approval with another keep list replaces the stored one", async () => {
  await atDesign(84);
  const o = rig();
  await o.approved({ keep: [A, B] });
  await o.approved({ keep: [{ ...B, title: "Local key" }], dropKeep: [A.sentence, B.sentence] });
  assert.deepEqual(stored()?.keep, [{ ...B, title: "Local key" }]);
});

test("a later approval with keep: [] leaves none stored", async () => {
  await atDesign(84);
  const o = rig();
  await o.approved({ keep: [A] });
  await o.approved({ keep: [] });
  const design = stored();
  assert.ok(design);
  assert.equal(Object.hasOwn(design, "keep"), false);
});

test("the approval writes the internal decisions at once and its result names what was written", async () => {
  await atDesign(84);
  /** @type {unknown[][]} */
  const calls = [];
  const r = await rig((issue, keep) => (calls.push([issue, keep]), "decisions to keep in P:\n  written: decisions/84-x")).approved({ keep: [A, B] }); // prettier-ignore
  assert.deepEqual(calls, [["84", [A, B]]]);
  assert.match(
    textOf(r),
    /is approved\..*\ndecisions to keep in P:\n {2}written: decisions\/84-x$/s,
  );
});

test("a Design the owner asks to change writes no decision", async () => {
  await atDesign(84);
  let called = 0;
  const r = await rig(() => (called++, "x")).answered({ keep: [B] }, { slices: { 1: "approve", 2: "change" } }); // prettier-ignore
  assert.match(textOf(r), /is NOT approved/);
  assert.equal(called, 0);
});

/** Calls the Design with `input`; asserts it is refused before any screen; returns the refusal.
 * @param {ReturnType<typeof rig>} o @param {Record<string, unknown>} input */
async function refusedBeforeScreen(o, input) {
  const before = o.sent.length;
  const p = o.call(input);
  await tick();
  assert.equal(o.sent.length, before, "no screen is shown");
  const r = await p;
  assert.ok(isError(r));
  return textOf(r);
}

/** #84 approved with [A, B], attacked with no finding, moved to Plan and back to Design. */
async function returnedToDesign() {
  await atDesign(84);
  const o = rig();
  await o.approved({ keep: [A, B] });
  const s = writeFlowRecord(84, (f) => saveAttack(f, [], "2026-12-22T10:00:00Z"));
  assert.ok("state" in s, "error" in s ? s.error : "");
  await moveTo(84, "plan");
  await moveTo(84, "waiting-owner");
  // The owner answered the wait card; his move back to Design, as the store makes it.
  const card = writeFlowRecord(84, (f) => ({
    state: { ...f, wait: { card: f.wait?.card ?? "", answered: true } },
  }));
  assert.ok("state" in card);
  const back = ownerMove(readTasks(), "84", "design", new Date().toISOString());
  assert.equal(back.error, undefined, back.error);
  writeTasks(back.list);
  assert.equal(findOpenFlow(readTasks(), "84")?.flow?.at, "design");
  return o;
}

const NAMED = /"Records are one file each", "The key stays local" \(internal\)/;

test("#235 a re-design after findings without keep is refused, naming the approved Design's decisions", async () => {
  await atDesign(84);
  const o = rig();
  await o.approved({ keep: [A, B] });
  const text = await refusedBeforeScreen(o, {});
  assert.match(text, /^design refused: earlier decisions to keep are missing from keep: /);
  assert.match(text, NAMED);
  assert.match(text, /from the approved Design\./);
});

test("#235 a return to Design saves earlierKeep; a re-design without keep is refused with its names; a new approval clears it", async () => {
  const o = await returnedToDesign();
  const flow = findOpenFlow(readTasks(), "84")?.flow;
  assert.equal(flow?.design, undefined);
  assert.deepEqual(flow?.earlierKeep, [A, B]);
  const text = await refusedBeforeScreen(o, {});
  assert.match(text, NAMED);
  assert.match(text, /from the Design approved before the return to Design\./);
  const r = await o.approved({ keep: [A, B] });
  assert.doesNotMatch(textOf(r), /removed on purpose/);
  assert.equal(Object.hasOwn(findOpenFlow(readTasks(), "84")?.flow ?? {}, "earlierKeep"), false);
});

test("#235 keep: [] passes after a return and the reply names every decision removed", async () => {
  const o = await returnedToDesign();
  const r = await o.approved({ keep: [] });
  assert.match(textOf(r), /Earlier decisions to keep removed on purpose: /);
  assert.match(textOf(r), NAMED);
});

test("#235 dropKeep with the right names passes and the reply names them; an unknown name is refused", async () => {
  await atDesign(84);
  const o = rig();
  await o.approved({ keep: [A, B] });
  const bad = await refusedBeforeScreen(o, { keep: [A], dropKeep: ["No such decision"] });
  assert.match(bad, /^design refused: dropKeep names "No such decision", not an earlier decision/);
  const r = await o.approved({ keep: [A], dropKeep: ["the key stays local"] });
  assert.match(textOf(r), /removed on purpose: "The key stays local" \(internal\)\./);
  assert.deepEqual(stored()?.keep, [A]);
});

test("#235 a decision kept under the same title passes, its sentence rewritten", async () => {
  await atDesign(84);
  const o = rig();
  await o.approved({ keep: [{ ...A, title: "One file" }] });
  const r = await o.approved({
    keep: [{ ...A, title: "One file", sentence: "Each record is a file" }],
  });
  assert.doesNotMatch(textOf(r), /removed on purpose/);
});

test("#235 an old record at Design with no earlierKeep and no approved Design is not refused", async () => {
  await atDesign(84);
  assert.equal(Object.hasOwn(findOpenFlow(readTasks(), "84")?.flow ?? {}, "earlierKeep"), false);
  await rig().approved({});
});

test("a refused internal part leaves the approval saved and names the refusal", async () => {
  await atDesign(84);
  const repo = testTempDir("xeno-designkeep-repo-");
  execFileSync("git", ["init", "-q"], { cwd: repo });
  const r = await rig((issue, keep) => landInternal(issue, keep, { projectDir: repo })).approved({ keep: [B] }); // prettier-ignore
  assert.match(textOf(r), /is approved\..*\nInternal decisions to keep NOT written: .*Add the line `\.claude\/library\/` to its \.gitignore\./s); // prettier-ignore
  assert.deepEqual(stored()?.keep, [B]);
  assert.equal(existsSync(path.join(repo, ".claude")), false);
});
