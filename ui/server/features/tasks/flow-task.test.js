import { test } from "node:test";
import assert from "node:assert/strict";
import {
  STEP_IDS,
  WAITING_IDS,
  FLOW_IDS,
  OWNER_STOPS,
  DISPLAY_NAMES,
  allowedMoves,
  fromLegacyTitle,
  move,
} from "./flow-machine.js";
import { FLOW_VERSION, REFUSAL, flowLine, flowNext, questionGate, setFlow } from "./flow-task.js";
import { approve, checkDesign, saveAttack } from "./design-record.js";
import { isOutsideMove } from "./flow-task.outside.js";

const READY_LINES = {
  ...Object.fromEntries(
    ["ui", "api", "server", "db", "external", "deploy"].map((k) => [k, "no change"]),
  ),
  test: "unit test: existing a.test.js. For this change, prove it works with npm test",
  notDelivered: "none",
};

/** @typedef {import("../../../lib/types.js").Task} Task */

const NOW = "2026-11-28T00:00:00.000Z";

/** A hand-built flow task. @param {Partial<Task> & { title: string }} over @returns {Task} */
const flowTask = (over) => ({
  id: "t1",
  owner: "agent",
  status: "pending",
  kind: "flow",
  created: NOW,
  ...over,
});

/** A task list with issue 84 placed at `id`: through setFlow where it allows a start
 * (steps but Plan and Build), else a hand-built flow task (Plan, Build, waiting states).
 * @param {string} id @returns {Task[]} */
function listAt(id) {
  if (id === "plan" || id === "build")
    return [
      flowTask({
        title: `#84 · ${DISPLAY_NAMES[id]}`,
        flow: { issue: "84", at: id, triage: 0, fix: 0, placed: id, v: FLOW_VERSION },
      }),
    ];
  if (STEP_IDS.includes(id)) {
    const r = setFlow([], { issue: 84, to: id }, NOW);
    assert.equal(r.error, undefined, `place at ${id}`);
    assert.equal(r.list[0]?.flow?.at, id);
    return r.list;
  }
  return [
    flowTask({
      title: `#84 · ${DISPLAY_NAMES[id]}`,
      flow: { issue: "84", at: id, triage: 0, fix: 0 },
    }),
  ];
}

/** A refusal: not ok, with a message. @param {ReturnType<typeof questionGate>} r */
function refused(r) {
  assert.equal(r.ok, false);
  assert.ok(!r.ok);
  assert.match(r.message, /^question refused:/);
  return r;
}

test("OWNER_STOPS is exactly the six owner stops, all known flow ids; Proof failed is none (#241)", () => {
  assert.deepEqual(
    [...OWNER_STOPS],
    [
      "direction",
      "design",
      "needs-information",
      "waiting-owner",
      "ready-not-committed",
      "ready-not-published",
    ],
  );
  for (const id of OWNER_STOPS) assert.ok(FLOW_IDS.includes(id), id);
  for (const id of ["publish", "waiting-proof", "done"]) assert.ok(!OWNER_STOPS.includes(id), id);
});

test("every step and waiting id: an owner stop and Proof pass, any other is refused at that id", () => {
  for (const id of [...STEP_IDS, ...WAITING_IDS]) {
    const r = questionGate(listAt(id), 84);
    if (OWNER_STOPS.includes(id) || id === "proof") assert.deepEqual(r, { ok: true }, id);
    else assert.equal(refused(r).at, id, id);
  }
});

test("at Proof the go-live question passes directly, for a number and a repo key; Waiting for the proof and Proof failed stay refused (#273)", () => {
  assert.deepEqual(questionGate(listAt("proof"), 84), { ok: true });
  assert.deepEqual(questionGate(listAt("proof"), undefined), { ok: true });
  const keyed = [
    flowTask({ title: "x#1 · Proof", flow: { issue: "x#1", at: "proof", triage: 0, fix: 0 } }),
  ];
  assert.deepEqual(questionGate(keyed, "x#1", { repos: ["x", "y"] }), { ok: true });
  assert.equal(refused(questionGate(listAt("waiting-proof"), 84)).at, "waiting-proof");
  assert.equal(refused(questionGate(listAt("proof-failed"), 84)).at, "proof-failed");
  assert.match(
    refused(questionGate(listAt("build"), 84)).message,
    /Proof \(the go-live question\)/,
  );
});

test("no issue (undefined, null, empty) with one open flow issue at Build is judged as #84 and refused", () => {
  const list = listAt("build");
  for (const issue of [undefined, null, ""]) {
    const r = refused(questionGate(list, issue));
    assert.equal(r.at, "build");
    assert.match(r.message, /^question refused: the question names no issue and #84 is the one issue open in the flow, so it counts as #84\. #84 is at Build/); // prettier-ignore
  }
});

test("an issue with no open flow task passes; so does a closed one", () => {
  assert.deepEqual(questionGate([], 84), { ok: true });
  assert.deepEqual(questionGate(listAt("build"), 85), { ok: true });
  const closed = listAt("build").map((t) => ({ ...t, status: /** @type {const} */ ("done") }));
  assert.deepEqual(questionGate(closed, 84), { ok: true });
});

test('"084", 84 and "84" are one issue', () => {
  const list = listAt("build");
  for (const issue of ["084", 84, "84"])
    assert.equal(refused(questionGate(list, issue)).at, "build");
});

test("a non-numeric issue is refused and the message says it must be a number", () => {
  const r = refused(questionGate(listAt("design"), "abc"));
  assert.match(r.message, /not a number/);
  assert.equal(r.at, undefined);
});

test("a title-only flow task is read and refused; one that cannot be read passes", () => {
  const titleOnly = [flowTask({ title: "#84 · Build · triage 0/2 · fix 0/3" })];
  assert.equal(titleOnly[0]?.flow, undefined);
  assert.equal(refused(questionGate(titleOnly, 84)).at, "build");
  const unreadable = [flowTask({ title: "#84 · Nowhere at all" })];
  assert.deepEqual(questionGate(unreadable, 84), { ok: true });
});

test("an open title-only task at Done passes", () => {
  const atDone = [flowTask({ title: "#84 · Done · triage 0/2 · fix 0/3" })];
  assert.equal(atDone[0]?.flow, undefined);
  assert.deepEqual(questionGate(atDone, 84), { ok: true });
});

test("the refusal names the issue, where it is, every owner stop, and the way out", () => {
  const { message } = refused(questionGate(listAt("build"), "084"));
  assert.match(message, /#84 is at Build/);
  for (const id of OWNER_STOPS) assert.ok(message.includes(DISPLAY_NAMES[id] ?? id), id);
  assert.match(message, /waiting-owner/);
});

test("following the refusal's way out reaches an owner stop", () => {
  const refusedIds = [...STEP_IDS, ...WAITING_IDS].filter(
    (id) => !OWNER_STOPS.includes(id) && id !== "proof",
  );
  assert.ok(refusedIds.length > 0);
  for (const id of refusedIds) {
    const list = listAt(id);
    const state = list[0]?.flow;
    assert.ok(state, id);
    const { message } = refused(questionGate(list, 84));
    const named = [...message.matchAll(/to:"([^"]+)"/g)].map((m) => m[1] ?? "");
    assert.ok(named.length > 0, `${id}: the refusal names a move`);
    for (const to of named) assert.equal(move(state, to).error, undefined, `${id} -> ${to}`);
    const first = move(state, named[0] ?? "").state;
    assert.ok(first, id);
    assert.ok(
      OWNER_STOPS.includes(first.at) || allowedMoves(first).includes("waiting-owner"),
      `${id} -> ${first.at}: an owner stop within one more move`,
    );
  }
  // waiting-proof allows only proof; the refusal must not promise waiting-owner as the first move.
  const proofMsg = refused(questionGate(listAt("waiting-proof"), 84)).message;
  assert.match(proofMsg, /to:"proof"/);
  assert.ok(!proofMsg.includes('to:"waiting-owner"'));
  assert.equal(proofMsg.match(/to:"([^"]+)"/)?.[1], "proof");
});

test("mark: a flow started through setFlow carries v 2, at Screening and when placed at a step", () => {
  assert.equal(FLOW_VERSION, 2);
  for (const to of [undefined, "design", "review"]) {
    const r = setFlow([], { issue: 84, to }, NOW);
    assert.equal(r.error, undefined);
    assert.equal(r.list[0]?.flow?.v, FLOW_VERSION, String(to));
  }
});

test("mark: v survives a chain of moves, including a return from a waiting state", () => {
  // A v2 flow leaves Design only with an approved, attacked Design: seed one.
  /** @type {Task[]} */
  let list = setFlow([], { issue: 84, to: "design" }, NOW).list.map((t) => {
    const flow = /** @type {import("../../../lib/types.js").FlowState} */ (t.flow);
    const checked = checkDesign({ lines: READY_LINES, slices: [{ title: "s", text: "t" }] });
    assert.ok(checked.design, checked.error);
    const ok = approve(flow, checked.design, { slices: { 1: "approve" } }, NOW).state;
    return { ...t, flow: ok && saveAttack(ok, [], NOW).state };
  });
  for (const to of ["waiting-owner", "design", "plan", "build"]) {
    const r = setFlow(list, { issue: 84, to }, NOW);
    assert.equal(r.error, undefined, to);
    list = r.list;
    assert.equal(list[0]?.flow?.at, to);
    assert.equal(list[0]?.flow?.v, FLOW_VERSION, `after ${to}`);
  }
});

test("mark: a flow task without v that is moved still has no v", () => {
  const old = flowTask({
    title: "#84 · Design",
    flow: { issue: "84", at: "design", triage: 0, fix: 0 },
  });
  let list = [old];
  for (const to of ["waiting-owner", "design", "plan"]) {
    const r = setFlow(list, { issue: 84, to }, NOW);
    assert.equal(r.error, undefined, to);
    list = r.list;
    assert.equal(list[0]?.flow?.at, to);
    assert.ok(!("v" in (list[0]?.flow ?? {})), `no v after ${to}`);
  }
});

// flowNext: what the orchestrator reads before its next move (pure, hand-built states).

/** @param {Partial<import("../../../lib/types.js").FlowState> & { at: string }} over */
const st = (over) => ({ issue: "84", triage: 0, fix: 0, prFix: 0, ...over });
/** @param {{ to: string }[]} ms */
const ids = (ms) => ms.map((m) => m.to);

test("flowNext: Design may stop; its doc is design.md", () => {
  const n = flowNext(st({ at: "design" }));
  assert.equal(n.mayStop, true);
  assert.equal(n.done, false);
  assert.equal(n.doc, "plugin/docs/flow/design.md");
  assert.deepEqual(ids(n.forward), ["plan"]);
  assert.deepEqual(ids(n.wayOut), ["waiting-owner", "waiting-issue"]);
});

test("flowNext: Plan may not stop; forward to Build (no stop), and back to Design, which says what it drops (#153)", () => {
  const n = flowNext(st({ at: "plan", v: FLOW_VERSION }));
  assert.equal(n.mayStop, false);
  assert.deepEqual(n.forward, [
    { to: "build", name: "Build", lands: "build", stop: false },
    {
      to: "design",
      name: "Design",
      lands: "design",
      stop: true,
      drops: "the approved Design, its Codex attack and its slices",
    },
  ]);
  assert.deepEqual(n.wayOut, [
    { to: "waiting-owner", name: "Waiting for the owner", lands: "waiting-owner", stop: true },
    { to: "waiting-issue", name: "Waiting issue", lands: "waiting-issue", stop: true },
  ]);
});

test("flowNext: Review goes forward to Fix, Commit and Ready, not committed", () => {
  const n = flowNext(st({ at: "review" }));
  assert.deepEqual(ids(n.forward), ["fix", "commit", "ready-not-committed", "design"]);
  assert.deepEqual(
    n.forward.map((m) => [m.lands, m.stop, m.forced]),
    [
      ["fix", false, undefined],
      ["commit", false, undefined],
      ["ready-not-committed", true, undefined],
      ["design", true, undefined],
    ],
  );
  assert.equal(n.doc, "plugin/docs/flow/review.md");
});

test("flowNext: Fix at its budget shows the forced waiting state of the fix move", () => {
  const n = flowNext(st({ at: "fix", fix: 3 }));
  const fix = n.forward.find((m) => m.to === "fix");
  assert.equal(fix?.lands, "waiting-owner");
  assert.equal(fix?.stop, true);
  assert.match(String(fix?.forced), /fix budget is used \(3\/3\)/);
  assert.deepEqual(ids(n.forward), ["fix", "commit", "ready-not-committed", "design"]);
});

test("flowNext: Build with an unfinished slice on a v2 flow shows Review refused, with the reason", () => {
  const design = {
    lines: READY_LINES,
    slices: [{ n: 1, title: "first", text: "x", done: false }],
    approvedAt: NOW,
  };
  const n = flowNext(
    /** @type {any} */ (st({ at: "build", v: FLOW_VERSION, design: /** @type {any} */ (design) })),
  );
  const review = n.forward.find((m) => m.to === "review");
  assert.equal(review?.lands, undefined);
  assert.match(String(review?.refused), /Build → Review is refused for #84: .*Open: 1 "first"/);
});

test("flowNext: Waiting for the proof and Proof failed may not stop (#241), unless the proof used its 3 starts; Waiting for the owner reads the doc of its from", () => {
  const p = flowNext(st({ at: "waiting-proof" }));
  assert.equal(p.mayStop, false);
  assert.equal(flowNext(st({ at: "proof-failed" })).mayStop, false);
  assert.equal(flowNext(st({ at: "waiting-proof", proofRun: { tries: 2 } })).mayStop, false);
  assert.equal(flowNext(st({ at: "waiting-proof", proofRun: { tries: 3 } })).mayStop, true);
  assert.equal(flowNext(st({ at: "proof", proofRun: { tries: 3 } })).mayStop, true);
  assert.equal(p.doc, "plugin/docs/flow/proof.md");
  assert.deepEqual(p.forward, [{ to: "proof", name: "Proof", lands: "proof", stop: false }]);
  const w = flowNext(st({ at: "waiting-owner", from: "build" }));
  assert.equal(w.doc, "plugin/docs/flow/build.md");
  assert.deepEqual(ids(w.forward), ["build", "design"]);
});

test("flowNext: the proof and publish waits read their step doc; waiting-owner and needs-information read their from", () => {
  const doc = (/** @type {string} */ at, /** @type {string | undefined} */ from) =>
    flowNext(st({ at, ...(from ? { from } : {}) })).doc;
  assert.equal(doc("waiting-proof", "publish"), "plugin/docs/flow/proof.md");
  assert.equal(doc("proof-failed", "proof"), "plugin/docs/flow/proof.md");
  assert.equal(doc("proof-failed", undefined), "plugin/docs/flow/proof.md");
  assert.equal(doc("ready-not-published", "publish"), "plugin/docs/flow/publish.md");
  assert.equal(doc("ready-not-published", undefined), "plugin/docs/flow/publish.md");
  assert.equal(doc("ready-not-committed", "review"), "plugin/docs/flow/commit.md");
  assert.equal(doc("waiting-owner", "review"), "plugin/docs/flow/review.md");
  assert.equal(doc("needs-information", "triage"), "plugin/docs/flow/triage.md");
});

test("flowNext: Waiting for the owner entered from Proof failed reads proof.md, also along proof → proof-failed → waiting-owner", () => {
  const doc = (/** @type {string} */ at, /** @type {string} */ from) =>
    flowNext(st({ at, from })).doc;
  assert.equal(doc("waiting-owner", "proof-failed"), "plugin/docs/flow/proof.md");
  assert.equal(doc("needs-information", "proof-failed"), "plugin/docs/flow/proof.md");
  assert.equal(doc("waiting-owner", "ready-not-published"), "plugin/docs/flow/publish.md");
  const failed = move(st({ at: "proof", v: FLOW_VERSION }), "proof-failed");
  assert.ok(failed.state, failed.error);
  const waiting = move(failed.state, "waiting-owner");
  assert.ok(waiting.state, waiting.error);
  assert.equal(waiting.state.from, "proof-failed");
  assert.equal(flowNext(waiting.state).doc, "plugin/docs/flow/proof.md");
});

test("flowNext: Done is done, with no moves, no doc and no stop", () => {
  assert.deepEqual(flowNext(st({ at: "done" })), {
    at: "done",
    done: true,
    mayStop: false,
    doc: null,
    forward: [],
    wayOut: [],
  });
});

test("flowNext: mayStop matches the owner stops plus waiting-issue on every id; the input is not changed", () => {
  for (const at of FLOW_IDS) {
    const s = st({ at, from: "build", fix: 3, v: FLOW_VERSION });
    const before = structuredClone(s);
    const n = flowNext(s);
    assert.deepEqual(s, before, at);
    const stops = OWNER_STOPS.includes(at) || at === "waiting-issue";
    assert.equal(n.mayStop, stops, at);
    // In a project the hub builds, the moves into Proof by an outside landing are not listed (#191).
    // Done's one exit (#232) is the store's, on a failed proof: flowNext of Done lists no move.
    const listed = at === "done" ? [] : allowedMoves(s).filter((to) => !isOutsideMove(at, to));
    assert.deepEqual([...ids(n.forward), ...ids(n.wayOut)].sort(), listed.sort(), at);
  }
});

test("flowNext: Waiting for the owner from Build may stop; it can return to Build or go to Design, and has no way out", () => {
  const n = flowNext(st({ at: "waiting-owner", from: "build", v: FLOW_VERSION }));
  assert.equal(n.mayStop, true);
  assert.deepEqual(ids(n.forward), ["build", "design"]);
  assert.deepEqual(n.wayOut, []);
  assert.equal(n.forward.find((m) => m.to === "build")?.lands, "build");
  assert.equal(n.forward.find((m) => m.to === "design")?.lands, "design");
  assert.equal(n.forward.find((m) => m.to === "design")?.stop, true);
});

test("flowNext: a legacy waiting-owner state with no from reads: no doc, every step is a way back", () => {
  const legacy = fromLegacyTitle("#84 · Waiting for the owner · triage 0/2 · fix 0/3");
  assert.ok(legacy);
  assert.equal(legacy.at, "waiting-owner");
  assert.equal(legacy.from, undefined);
  const n = flowNext(legacy);
  assert.equal(n.doc, null);
  assert.equal(n.mayStop, true);
  assert.deepEqual(ids(n.forward), [...STEP_IDS]);
  assert.deepEqual(n.wayOut, []);
});

test("flowNext: on a v2 flow Design to Plan is refused until the Design record is ready", () => {
  const notReady = flowNext(st({ at: "design", v: FLOW_VERSION }));
  const refusedPlan = notReady.forward.find((m) => m.to === "plan");
  assert.equal(refusedPlan?.lands, undefined);
  assert.match(
    String(refusedPlan?.refused),
    /Design → Plan is refused for #84: .*not approved the Design/,
  );

  const checked = checkDesign({ lines: READY_LINES, slices: [{ title: "s", text: "t" }] });
  assert.ok(checked.design, checked.error);
  const approved = approve(
    st({ at: "design", v: FLOW_VERSION }),
    checked.design,
    { slices: { 1: "approve" } },
    NOW,
  ).state;
  assert.ok(approved);
  const ready = saveAttack(approved, [], NOW).state;
  assert.ok(ready);
  const plan = flowNext(ready).forward.find((m) => m.to === "plan");
  assert.equal(plan?.refused, undefined);
  assert.equal(plan?.lands, "plan");
});

// flowLine: the one-line status of op "flow" and op "next" (pure, hand-built states).

test("flowLine: a budget-forced move reads forced with its reason, on one line, never refused", () => {
  const line = flowLine(st({ at: "fix", fix: 3, fixBy: "code" }), false, false);
  assert.match(line, /^#84 is at Fix \(triage 0\/2, fix 3\/3, PR fix 0\/3, Fix entered by the code review\)\. /); // prettier-ignore
  assert.match(line, /fix forced to Waiting for the owner, stop \(.*fix budget is used \(3\/3\)/);
  assert.doesNotMatch(line, REFUSAL);
  assert.equal(line.includes("\n"), false);
});

test("flowLine: a blocked move reads blocked with its reason, on one line, never refused", () => {
  const design = {
    lines: READY_LINES,
    slices: [{ n: 1, title: "first", text: "x", done: false }],
    approvedAt: NOW,
  };
  const line = flowLine(
    /** @type {any} */ (st({ at: "build", v: FLOW_VERSION, design: /** @type {any} */ (design) })),
    false,
    false,
  );
  assert.match(
    line,
    /review blocked \(a slice of the approved Design is not finished\. Open: 1 "first"/,
  );
  assert.doesNotMatch(line, REFUSAL);
  assert.equal(line.includes("\n"), false);
});

// Publish → Waiting for the proof (#131): checked for every flow, old ones included.

/** A flow task at Publish, with or without the v2 mark. @param {boolean} v2 @returns {Task[]} */
const atPublish = (v2) => [
  flowTask({
    title: "#84 · Publish",
    flow: { issue: "84", at: "publish", triage: 0, fix: 0, ...(v2 ? { v: FLOW_VERSION } : {}) },
  }),
];

test("publish: an old flow (no v) is refused by the check, in the MOVE_CHECKS format; the list is kept", () => {
  /** @type {string[]} */ const asked = [];
  const list = atPublish(false);
  const r = setFlow(list, { issue: 84, to: "waiting-proof" }, NOW, {
    publishCheck: (issue) => (asked.push(issue), { ready: false, missing: "#84 is not merged" }),
  });
  assert.equal(
    r.error,
    'op "flow" refused: the move Publish → Waiting for the proof is refused for #84: #84 is not merged',
  );
  assert.equal(r.list, list);
  assert.deepEqual(asked, ["84"]);
});

test("publish: a ready check lets a v2 flow and an old flow move to Waiting for the proof", () => {
  for (const v2 of [true, false]) {
    const r = setFlow(atPublish(v2), { issue: 84, to: "waiting-proof" }, NOW, {
      publishCheck: () => ({ ready: true }),
    });
    assert.equal(r.error, undefined, String(v2));
    assert.equal(r.list[0]?.flow?.at, "waiting-proof");
  }
});

test("publish: setFlow with no check fails closed on that move only; other moves never ask it", () => {
  const none = setFlow(atPublish(true), { issue: 84, to: "waiting-proof" }, NOW);
  assert.match(none.error ?? "", /refused for #84: no publish check was given to this move/);
  let asked = 0;
  const check = () => (asked++, { ready: false, missing: "x" });
  for (const to of ["ready-not-published", "waiting-owner"]) {
    const r = setFlow(atPublish(true), { issue: 84, to }, NOW, { publishCheck: check });
    assert.equal(r.error, undefined, to);
  }
  assert.equal(asked, 0);
});

test("publish: the other MOVE_CHECKS keep their version gate; flowNext reads no check", () => {
  // An old flow at Build with no slices still moves to Review (slicesFinished is v2-only).
  const build = flowTask({
    title: "#84 · Build",
    flow: { issue: "84", at: "build", triage: 0, fix: 0 },
  });
  const r = setFlow([build], { issue: 84, to: "review" }, NOW, {
    publishCheck: () => ({ ready: false, missing: "x" }),
  });
  assert.equal(r.error, undefined);
  const wp = flowNext(st({ at: "publish" })).forward.find((m) => m.to === "waiting-proof");
  assert.deepEqual(wp, {
    to: "waiting-proof",
    name: "Waiting for the proof",
    lands: "waiting-proof",
    stop: false, // #241: the proof starts by itself, no stop
  });
});
