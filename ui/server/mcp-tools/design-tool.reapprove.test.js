// The Design shown again over an approved one (#292): only the changed parts are asked; nothing
// changed shows no screen and renews the approval; a change only to general lines asks one answer;
// a slice approved one by one stays approved; the owner's Design switch (#222) answers the asked
// parts. The real waitFor; GAME_DIR is a temp dir; nothing goes to GitHub.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-designagain-");
process.env.GAME_DIR = scratch;
const { makeDesignTool } = await import("./design-tool.js");
const { makeCallerQueue } = await import("../core/session-permissions.js");
const { makeWaitFor, applyAnswer, BOOT } = await import("../core/connection.js");
const { readTasks, writeFlowRecord } = await import("../features/tasks/tasks-store.js");
const { findOpenFlow } = await import("../features/tasks/flow-task.js");
const { answerFindings, approve, checkDesign, designReady } =
  await import("../features/tasks/design-record.js");
const { answerOther } = await import("../features/tasks/design-record.other.js");
const { defaultRules } = await import("../core/owner-rules.js");
const { textOf, isError, LINES, SLICES, attacked, dispatched } =
  await import("./design-tool-test-support.js");

/** @typedef {import("../core/connection.js").PendingHolder} PendingHolder */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {{ slices: Array<{ n: number, approved?: true }>, changed?: { lines: string[], keep: number[], removed: unknown[], removedKeep: string[] }, loss: boolean }} Screen */

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

const tick = () => new Promise((r) => setImmediate(r));
const flow = () => findOpenFlow(readTasks(), "84")?.flow;
const S2 = { title: "Second", text: "do two, changed" };

/** #84 approved (SLICES, LINES), attacked with F1, F1 answered `answer` (default "change") after
 * the approval. @param {"change" | "leave"} [answer] */
async function afterFindings(answer = "change") {
  await attacked(84, [{ id: "F1", severity: "P1", text: "x" }]);
  const a = writeFlowRecord(84, (f) => answerFindings(f, { F1: answer }, "2026-11-28T10:10:00Z"));
  assert.ok("state" in a);
}

/** The tool over the real waitFor; `rule`: the owner's Design switch on. @param {boolean} [rule] */
function rig(rule = false) {
  /** @type {PendingHolder} */
  const holder = { pending: new Map(), activitySeq: 0 };
  /** @type {OutMsg[]} */
  const sent = [];
  const send = (/** @type {OutMsg} */ m) => sent.push(m);
  const ls = { id: null, ownerRules: { ...defaultRules(), design: rule }, send };
  let published = 0;
  const callers = makeCallerQueue();
  const tool = makeDesignTool(makeWaitFor(send, holder), /** @type {any} */ (() => undefined), callers, () => (published++, { ids: {}, failed: [] }), undefined, () => null, () => ls); // prettier-ignore
  /** Shows the Design (`over` its lines and slices); answers `values` if a screen is shown (a
   * screen shown with no `values`, or a refused answer, is closed so the call ends).
   * @param {Record<string, unknown>} over @param {Record<string, unknown>} [values] */
  const show = async (over, values) => {
    const before = sent.filter((m) => m.type === "design").length;
    const p = tool.handler(/** @type {any} */ ({ op: "design", issue: 84, lines: LINES, slices: SLICES, ...over }), dispatched(callers, "mcp__ui__design", "main", "m")); // prettier-ignore
    await tick();
    const screens = sent.filter((m) => m.type === "design");
    const screen = screens.length > before ? /** @type {{ id: number, input: Screen }} */ (/** @type {unknown} */ (screens.at(-1))) : undefined; // prettier-ignore
    const applied = screen && values ? applyAnswer(holder, { id: screen.id, boot: BOOT, payload: { values } }) : undefined; // prettier-ignore
    if (screen && !applied?.applied) applyAnswer(holder, { id: /** @type {number} */ (screen?.id), boot: BOOT, payload: { cancelled: true } }); // prettier-ignore
    return { screen: screen?.input, applied, text: textOf(await p), r: await p };
  };
  /** Starts the call only (for a test that writes the record while it runs).
   * @param {Record<string, unknown>} over */
  const start = (over) =>
    tool.handler(/** @type {any} */ ({ op: "design", issue: 84, lines: LINES, slices: SLICES, ...over }), dispatched(callers, "mcp__ui__design", "main", "m")); // prettier-ignore
  return { show, start, sent, published: () => published };
}

test("fix 1: after Other on the findings an unchanged re-send shows the screen with one answer; Other there approves nothing", async () => {
  await afterFindings();
  const o = writeFlowRecord(84, (f) => answerOther(f, "2026-11-28T10:20:00Z"));
  assert.ok("state" in o);
  const before = flow()?.design?.approvedAt;
  const other = await rig().show({}, { other: "keep slice 2 as it is" });
  assert.ok(other.screen, "the screen is shown, no silent renewal");
  assert.deepEqual(
    other.screen.slices.map((s) => s.approved),
    [true, true],
  );
  assert.match(other.text, /NOT approved: the owner answered Other/);
  assert.equal(flow()?.design?.approvedAt, before, "Other approves nothing");
  assert.equal(designReady(/** @type {any} */ (flow())).ready, false);
  const r = await rig().show({}, { slices: {}, lines: "approve" });
  assert.match(r.text, /^The Design of #84 is approved\. Slices/);
  assert.equal(designReady(/** @type {any} */ (flow())).ready, true);
});

test("fix 3: an answer that is not a plain allowed string (a one-element array) is refused, nothing approved", async () => {
  await afterFindings();
  const before = flow()?.design?.approvedAt;
  const r = await rig().show({ slices: [SLICES[0], S2] }, { slices: { 2: ["change"] } });
  assert.match(String(r.applied?.reason), /was incomplete/);
  assert.equal(flow()?.design?.approvedAt, before);
  assert.equal(flow()?.design?.slices[1]?.text, SLICES[1]?.text);
});

test("fix 5: a record written between the compare and the renewal refuses it; the newer record stays, nothing published", async () => {
  await afterFindings("leave");
  const o = rig();
  const p = o.start({});
  await tick();
  const design = /** @type {import("../features/tasks/design-record.js").Design} */ (
    checkDesign({ lines: LINES, slices: SLICES }).design
  );
  const newer = writeFlowRecord(84, (f) =>
    approve(f, design, { slices: { 1: "approve", 2: "approve" } }, "2026-11-28T11:00:00Z"),
  );
  assert.ok("state" in newer);
  const r = await p;
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), /Design record of #84 changed[\s\S]*nothing was written/);
  assert.equal(flow()?.design?.approvedAt, "2026-11-28T11:00:00Z");
  assert.equal(o.published(), 0);
  assert.equal(o.sent.length, 0, "no screen");
});

test("one changed slice: only that slice is asked; an answer for the folded one is refused; its approval renews the Design", async () => {
  await afterFindings();
  const o = rig();
  const all = await o.show({ slices: [SLICES[0], S2] }, { slices: { 1: "approve", 2: "approve" } });
  assert.deepEqual(
    all.screen?.slices.map((s) => s.approved ?? false),
    [true, false],
  );
  assert.match(String(all.applied?.reason), /every asked slice \(2\) needs/);
  const before = flow()?.design?.approvedAt;
  const r = await o.show({ slices: [SLICES[0], S2] }, { slices: { 2: "approve" } });
  assert.match(r.text, /^The Design of #84 is approved\. Slices: 1\. First; 2\. Second\./);
  assert.notEqual(flow()?.design?.approvedAt, before);
  assert.equal(flow()?.design?.slices[1]?.text, S2.text);
  assert.equal(designReady(/** @type {any} */ (flow())).ready, true);
});

test("a finding answered change, then the same Design: the screen is shown, nothing renewed; a real rewrite approved clears it", async () => {
  await afterFindings();
  const before = flow()?.design?.approvedAt;
  const same = await rig().show({});
  assert.ok(same.screen, "the screen is shown");
  assert.deepEqual(
    same.screen.slices.map((s) => s.approved),
    [true, true],
  );
  assert.match(same.text, /closed the screen/);
  assert.equal(flow()?.design?.approvedAt, before, "nothing renewed");
  const ready = designReady(/** @type {any} */ (flow()));
  assert.match("missing" in ready ? ready.missing : "ready", /F1 was answered "change"/);
  const r = await rig().show({ slices: [SLICES[0], S2] }, { slices: { 2: "approve" } });
  assert.match(r.text, /is approved\./);
  assert.equal(designReady(/** @type {any} */ (flow())).ready, true);
});

test("no change and nothing of the owner open: no screen, the approval is renewed under the stamp check, comments written again", async () => {
  await afterFindings("leave");
  const o = rig();
  const before = flow()?.design?.approvedAt;
  const r = await o.show({});
  assert.equal(r.screen, undefined, "no screen");
  assert.ok(!isError(r.r), r.text);
  assert.match(
    r.text,
    /is approved: nothing changed since the owner's approval, so no screen was shown/,
  );
  assert.notEqual(flow()?.design?.approvedAt, before);
  assert.equal(designReady(/** @type {any} */ (flow())).ready, true);
  assert.equal(o.published(), 1);
});

test("a change only to the test line: no slice asked, the line marked, one 'lines' answer approves", async () => {
  await afterFindings();
  const o = rig();
  const test2 = { ...LINES, test: `${LINES.test} and a script` };
  const wrong = await o.show({ lines: test2 }, { slices: { 1: "approve", 2: "approve" } });
  assert.deepEqual(
    wrong.screen?.slices.map((s) => s.approved),
    [true, true],
  );
  assert.deepEqual(wrong.screen?.changed, { lines: ["test"], keep: [], removed: [], removedKeep: [] }); // prettier-ignore
  assert.match(String(wrong.applied?.reason), /the changed lines need "approve" or "change"/);
  const change = await o.show({ lines: test2 }, { slices: {}, lines: "change", change: "no" });
  assert.match(change.text, /NOT approved: the owner asked to change the changed lines/);
  const r = await o.show({ lines: test2 }, { slices: {}, lines: "approve" });
  assert.match(r.text, /^The Design of #84 is approved\./);
  assert.equal(flow()?.design?.lines.test, test2.test);
});

test("mixed then same: a slice approved while another is changed stays approved; the whole approval clears it", async () => {
  await afterFindings();
  const o = rig();
  const S1 = { title: "First", text: "do one, changed" };
  const mixed = await o.show({ slices: [S1, S2] }, { slices: { 1: "approve", 2: "change" }, change: "split 2" }); // prettier-ignore
  assert.match(mixed.text, /NOT approved: the owner asked to change slice 2\. His words: split 2/);
  assert.deepEqual(flow()?.partApproved, [{ n: 1, ...S1 }]);
  const S2b = { title: "Second", text: "do two, split" };
  const next = await o.show({ slices: [S1, S2b] }, { slices: { 2: "approve" } });
  assert.deepEqual(
    next.screen?.slices.map((s) => s.approved ?? false),
    [true, false],
  );
  assert.match(next.text, /is approved\./);
  assert.equal(Object.hasOwn(flow() ?? {}, "partApproved"), false, "cleared by the approval");
  const same = await o.show({ slices: [S1, S2b] });
  assert.equal(same.screen, undefined, "then the same Design shows no screen");
  assert.match(same.text, /no screen was shown/);
});

test("#222 the owner's Design switch answers only the asked parts, a slice or the changed lines", async () => {
  await afterFindings();
  const r = await rig(true).show({ slices: [SLICES[0], S2] });
  assert.equal(r.screen, undefined, "the rule answered, no screen");
  assert.match(r.text, /is approved\./);
  assert.equal(flow()?.design?.slices[1]?.text, S2.text);
  const lines = await rig(true).show({ slices: [SLICES[0], S2], lines: { ...LINES, ui: "a button" } }); // prettier-ignore
  assert.equal(lines.screen, undefined);
  assert.match(lines.text, /is approved\./);
  assert.equal(flow()?.design?.lines.ui, "a button");
});
