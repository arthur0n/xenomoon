// #153: Waiting issue, the state of an issue that cannot go on until another issue lands. Not an
// owner stop and no card; the landing of the other issue at Waiting for the proof or Done sends it
// back to the step it left, in the same board write. Pure list code: no board file is written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-wait-issue-"));
const machine = await import("./flow-machine.js");
const { setFlow, flowLine } = await import("./flow-task.js");
const { objectiveLines } = await import("./flow-objective.js");
const { FLOW_IDS, WAITING_IDS, OWNER_STOPS, allowedMoves, move, title, fromLegacyTitle } = machine;

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
const NOW = "2026-12-11T00:00:00.000Z";
const I = "waiting-issue";
const READY = { publishCheck: () => /** @type {{ ready: true }} */ ({ ready: true }) };

/** An open flow task of a flow from before FLOW_VERSION (no move checks). @param {string} id
 * @param {Partial<FlowState> & { issue: string, at: string }} f @returns {Task} */
function flowTask(id, f) {
  const state = { triage: 0, fix: 0, prFix: 0, ...f };
  return { id, title: title(state), owner: "agent", status: "in_progress", kind: "flow", flow: state, created: NOW }; // prettier-ignore
}
/** @param {Task[]} list @param {string} issue */
const stateOf = (list, issue) => list.find((t) => t.flow?.issue === issue)?.flow;

test("wait-issue: one state of the list, a waiting state, not an owner stop", () => {
  assert.ok(FLOW_IDS.includes(I));
  assert.ok(WAITING_IDS.includes(I));
  assert.ok(!OWNER_STOPS.includes(I));
});

test("wait-issue: every step may enter it; the only move out by hand is the return to `from`", () => {
  for (const at of machine.STEP_IDS) {
    const s = move({ issue: "84", at, triage: 1, fix: 2, prFix: 0 }, I).state;
    assert.equal(s?.at, I, at);
    assert.equal(s?.from, at, at);
    assert.deepEqual(allowedMoves(/** @type {FlowState} */ (s)), [at], at);
  }
  const w = { issue: "84", at: I, from: "build", waitsFor: "85", triage: 1, fix: 2, prFix: 0 };
  assert.match(move(w, "review").error ?? "", /Allowed: build\./);
  const back = move(w, "build").state;
  assert.deepEqual(
    back,
    { issue: "84", at: "build", triage: 1, fix: 2, prFix: 0 },
    "from and waitsFor dropped, counters kept",
  );
});

test("wait-issue: the title shows Waiting issue #X and reads back; a title without the new fields reads as today", () => {
  const w = { issue: "84", at: I, from: "build", waitsFor: "85", triage: 1, fix: 0 };
  assert.equal(title(w), "#84 · Waiting issue #85 (from Build) · triage 1/2 · fix 0/3");
  assert.deepEqual(fromLegacyTitle(title(w)), w);
  assert.equal(
    title({ issue: "84", at: "build", triage: 0, fix: 0 }),
    "#84 · Build · triage 0/2 · fix 0/3",
  );
  assert.deepEqual(fromLegacyTitle("#84 · Waiting for the owner (from Build) · triage 0/2 · fix 0/3"), {
    issue: "84", at: "waiting-owner", from: "build", triage: 0, fix: 0,
  }); // prettier-ignore
});

test("wait-issue: a move into it records waitsFor and the step left; the status line names the wait", () => {
  const list = [
    flowTask("t1", { issue: "85", at: "build" }),
    flowTask("t2", { issue: "84", at: "build" }),
  ];
  const r = setFlow(list, { issue: 84, to: I, waitsFor: "085" }, NOW);
  assert.equal(r.error, undefined);
  const s = stateOf(r.list, "84");
  assert.deepEqual(s, { issue: "84", at: I, from: "build", waitsFor: "85", triage: 0, fix: 0, prFix: 0 }); // prettier-ignore
  assert.match(r.list[1]?.title ?? "", /^#84 · Waiting issue #85 \(from Build\)/);
  assert.match(
    r.info ?? "",
    /^#84 is at Waiting issue #85 \(from Build\) .*May stop: yes\. Next: build → Build/,
  );
  assert.equal(r.list.length, 2, "no card, no other task");
});

test("wait-issue: refused, list unchanged, each with what to do instead", () => {
  const list = [
    flowTask("t1", { issue: "84", at: "build" }),
    flowTask("t2", { issue: "85", at: "waiting-proof" }),
    { ...flowTask("t3", { issue: "86", at: "done" }), status: /** @type {const} */ ("done") },
    flowTask("t4", { issue: "87", at: I, from: "plan", waitsFor: "88" }),
    flowTask("t5", { issue: "88", at: "build" }),
  ];
  /** @type {Array<[object, RegExp]>} */
  const cases = [
    [
      { to: I },
      /needs "waitsFor", the number of the issue #84 waits for\. Send \{op:"flow", issue:84, to:"waiting-issue", waitsFor:<issue>\}/,
    ],
    [{ to: I, waitsFor: "x" }, /needs "waitsFor"/],
    [{ to: I, waitsFor: 84 }, /#84 cannot wait for itself\. Name in "waitsFor" the other issue/],
    [
      { to: I, waitsFor: 99 },
      /#99 is not an open flow issue on this board.*Start the flow of #99 first/,
    ],
    [
      { to: I, waitsFor: 85 },
      /#85 is at Waiting for the proof.*nothing to wait for\. Go on with #84/,
    ],
    [{ to: I, waitsFor: 86 }, /#86 is Done, so there is nothing to wait for\. Go on with #84/],
    [{ to: I, waitsFor: 87 }, /#87 itself waits for #88.*no chain, no circle/],
    [
      { to: "review", waitsFor: 88 },
      /"waitsFor" goes only with to:"waiting-issue"\. Send the move without it/,
    ],
  ];
  for (const [op, re] of cases) {
    const r = setFlow(list, { issue: 84, ...op }, NOW);
    assert.match(r.error ?? "", /^op "flow" refused: /, JSON.stringify(op));
    assert.match(r.error ?? "", re, JSON.stringify(op));
    assert.equal(r.list, list, JSON.stringify(op));
  }
});

test("wait-issue: the move that lands an issue at Waiting for the proof releases its waiters in the same list", () => {
  const design = /** @type {FlowState["design"]} */ (/** @type {unknown} */ ({ approvedAt: NOW, lines: {}, slices: [] })); // prettier-ignore
  const attack = /** @type {FlowState["attack"]} */ ({ at: NOW, findings: [], answers: {} });
  const list = [
    flowTask("t1", { issue: "85", at: "publish" }),
    flowTask("t2", {
      issue: "84",
      at: I,
      from: "fix",
      waitsFor: "85",
      triage: 1,
      fix: 2,
      design,
      attack,
    }),
    flowTask("t3", { issue: "86", at: I, from: "plan", waitsFor: "85" }),
    flowTask("t4", { issue: "87", at: I, from: "plan", waitsFor: "88" }),
    flowTask("t5", { issue: "88", at: "build" }),
  ];
  const r = setFlow(list, { issue: 85, to: "waiting-proof" }, NOW, READY);
  assert.equal(r.error, undefined);
  assert.deepEqual(stateOf(r.list, "84"), {
    issue: "84",
    at: "fix",
    triage: 1,
    fix: 2,
    prFix: 0,
    design,
    attack,
  });
  assert.equal(r.list[1]?.title, "#84 · Fix · triage 1/2 · fix 2/3");
  assert.equal(stateOf(r.list, "86")?.at, "plan");
  assert.equal(stateOf(r.list, "87")?.at, I, "a wait on another issue stays");
  assert.match(r.info ?? "", /\n#84 goes on at Fix\.\n#86 goes on at Plan\.$/);
});

test("wait-issue: Done releases too; a move that lands elsewhere releases nothing", () => {
  const list = [flowTask("t1", { issue: "85", at: "proof" }), flowTask("t2", { issue: "84", at: I, from: "build", waitsFor: "85" })]; // prettier-ignore
  const other = setFlow(list, { issue: 85, to: "proof-failed" }, NOW);
  assert.equal(stateOf(other.list, "84")?.at, I);
  assert.doesNotMatch(other.info ?? "", /goes on/);
  const done = setFlow(list, { issue: 85, to: "done" }, NOW);
  assert.equal(stateOf(done.list, "84")?.at, "build");
  assert.match(done.info ?? "", /#84 goes on at Build\./);
});

test("wait-issue: the next-issue pick passes over a waiting issue (serial and parallel)", () => {
  const rules = { noAgentPush: false, stop: null };
  const tagged = (/** @type {"serial" | "parallel"} */ shape) => [
    flowTask("t1", { issue: "84", at: I, from: "build", waitsFor: "85" }),
    flowTask("t2", { issue: "85", at: "build" }),
    { id: "t3", title: "close", owner: /** @type {const} */ ("user"), status: /** @type {const} */ ("in_progress"), kind: /** @type {const} */ ("objective"), created: NOW, tag: { shape, limit: 1, issues: [{ issue: 84 }, { issue: 85 }] } }, // prettier-ignore
  ];
  for (const shape of /** @type {const} */ (["serial", "parallel"])) {
    const list = tagged(shape);
    const lines = objectiveLines(list, rules) ?? [];
    assert.match(lines[0] ?? "", /^#84 waits for #85: it goes on at Build by itself when #85 reaches Waiting for the proof or Done/, shape); // prettier-ignore
    const s85 = /** @type {FlowState} */ (stateOf(list, "85"));
    assert.equal(lines[1], flowLine(s85, false, false, rules), shape);
  }
});
