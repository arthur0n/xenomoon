// The owner's findings switch (#222 slice 2): on, the design tool answers the findings screen by his
// rule (agree = change, disagree = leave, drops stay, the "0 kept" screen OK'd) through the same
// applier as his click, with no screen; the reply and the record equal those of a click with the
// same answers; one line goes to his list and his chat. Off: the screen shows as today. The real
// waitFor and applyAnswer of connection.js; GAME_DIR is a temp dir, never a real project.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-designrules-"));
process.env.GAME_DIR = scratch;
const { makeDesignTool } = await import("./design-tool.js");
const { makeCallerQueue } = await import("../core/session-permissions.js");
const { makeWaitFor, applyAnswer, BOOT } = await import("../core/connection.js");
const store = await import("../features/tasks/tasks-store.js");
const { findOpenFlow } = await import("../features/tasks/flow-task.js");
const { dropFinding } = await import("../features/tasks/design-record.js");
const { defaultRules } = await import("../core/owner-rules.js");
const { textOf, isError, attacked, atDesign, LINES, SLICES, FINDINGS, say, dispatched } =
  await import("./design-tool-test-support.js");

/** @typedef {import("../core/connection.js").PendingHolder} PendingHolder */
/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("../../lib/types.js").FlowState} FlowState */

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

const tick = () => new Promise((r) => setImmediate(r));
/** An ISO timestamp in JSON. */
const TS = /"\d{4}-\d\d-\d\dT[^"]+"/g;

/** The saved attack of #84, its timestamps blanked, as JSON. */
function attackJson() {
  const flow = /** @type {FlowState | undefined} */ (findOpenFlow(store.readTasks(), "84")?.flow);
  assert.ok(flow?.attack, "a saved attack");
  return JSON.stringify(flow.attack).replace(TS, '"T"');
}

/** The flow record of #84 (the approved Design with it), timestamps blanked, as JSON. */
function flowJson() {
  const flow = /** @type {FlowState | undefined} */ (findOpenFlow(store.readTasks(), "84")?.flow);
  assert.ok(flow?.design, "an approved Design");
  return JSON.stringify(flow).replace(TS, '"T"');
}

/** #84 attacked with the fixed findings, `ids` dropped. @param {string[]} ids */
async function setup(ids) {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  await attacked(
    84,
    FINDINGS.map((f) => ({ ...f, title: `title ${f.id}` })),
  );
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

/** The design tool over the real waitFor; the calling session's `which` switch is `on`.
 * @param {boolean} on @param {"findings" | "design"} [which] */
function rig(on, which = "findings") {
  /** @type {PendingHolder} */
  const holder = { pending: new Map(), activitySeq: 0 };
  /** @type {OutMsg[]} */
  const sent = [];
  const send = (/** @type {OutMsg} */ m) => sent.push(m);
  const ls = { id: null, ownerRules: { ...defaultRules(), [which]: on }, send };
  const callers = makeCallerQueue();
  /** The Design and Plan comments asked for: the issue and the approved Design each was made of. */
  /** @type {string[]} */
  const published = [];
  const tool = makeDesignTool(
    makeWaitFor(send, holder),
    /** @type {any} */ (() => undefined),
    callers,
    ({ issue, flow }) => {
      published.push(JSON.stringify({ issue, design: flow.design }).replace(TS, '"T"'));
      return { ids: {}, failed: [] };
    },
    undefined,
    undefined,
    () => ls,
  );
  /** @param {Record<string, unknown>} input */
  const call = (input) =>
    tool.handler(
      /** @type {any} */ ({ title: undefined, findings: undefined, ...input }),
      dispatched(callers, "mcp__ui__design", "main", "main-1"),
    );
  /** The owner's click on the last card shown. @param {unknown} payload */
  const click = (payload) =>
    applyAnswer(holder, {
      id: /** @type {number} */ (sent.at(-1)?.id),
      boot: BOOT,
      payload: /** @type {any} */ (payload),
    });
  const screens = () => sent.filter((m) => m.type === "design");
  return { ls, sent, call, click, screens, tool, published };
}

/** F1 and F3 agreed, F2 disagreed (F4 dropped). */
const VIEWS = [say("F1"), { ...say("F2"), view: /** @type {const} */ ("disagree") }, say("F3")];
const FIND = { op: "findings", issue: 84, findings: VIEWS };
const LINE = "#84 findings: 2 changed, 1 left, 1 dropped: answered by your rule";

void test("rule on: no screen; agree = change, disagree = leave, the drop stays; reply and record equal a click with those answers; one line to the list and the chat", async () => {
  await setup(["F4"]);
  const on = rig(true);
  const r = await on.call(FIND);
  assert.ok(!isError(r), textOf(r));
  assert.equal(on.screens().length, 0, "no screen shown");
  const ruled = { text: textOf(r), attack: attackJson() };
  assert.match(ruled.attack, /"F2":\{"answer":"leave"/);
  assert.match(ruled.attack, /"F1":\{"answer":"change"/);
  assert.match(ruled.attack, /"drops":\{"F4":/);
  assert.doesNotMatch(ruled.attack, /"F4":\{"answer"/);
  assert.deepEqual(
    on.ls.ownerRules.lines.map((l) => l.text),
    [LINE],
  );
  assert.deepEqual(
    on.sent.filter((m) => m.type === "status"),
    [{ type: "status", text: LINE, ownerRule: true }],
  );

  await setup(["F4"]);
  const off = rig(false);
  const p = off.call(FIND);
  await tick();
  assert.equal(off.screens().length, 1, "switch off: the screen shows");
  assert.equal(
    off.click({ values: { findings: { F1: "change", F2: "leave", F3: "change" } } }).applied,
    true,
  );
  const c = await p;
  assert.deepEqual({ text: textOf(c), attack: attackJson() }, ruled, "the same as a click");
  assert.deepEqual(off.ls.ownerRules.lines, [], "no line when the owner clicked");
  assert.equal(
    off.sent.some((m) => m.type === "status"),
    false,
  );
});

void test("rule on: the 0-kept screen is OK'd as by a click; a line says so", async () => {
  await setup(["F1", "F2", "F3", "F4"]);
  const on = rig(true);
  const r = await on.call({ op: "findings", issue: 84, findings: [] });
  assert.equal(on.screens().length, 0);
  const ruled = { text: textOf(r), attack: attackJson() };
  assert.match(ruled.text, /OK'd "0 kept, 4 dropped" on #84/);
  assert.deepEqual(
    on.ls.ownerRules.lines.map((l) => l.text),
    ["#84 findings: 0 kept, 4 dropped: OK'd by your rule"],
  );

  await setup(["F1", "F2", "F3", "F4"]);
  const off = rig(false);
  const p = off.call({ op: "findings", issue: 84, findings: [] });
  await tick();
  assert.equal(off.click({ values: { noneKeptOk: true } }).applied, true);
  assert.deepEqual({ text: textOf(await p), attack: attackJson() }, ruled);
});

void test("rule on: the tool's name, description and schema are those of the switch off; the switch is read at call time", async () => {
  await setup(["F4"]);
  const on = rig(true);
  const off = rig(false);
  assert.equal(on.tool.name, off.tool.name);
  assert.equal(on.tool.description, off.tool.description);
  assert.deepEqual(Object.keys(on.tool.inputSchema), Object.keys(off.tool.inputSchema));
  on.ls.ownerRules.findings = false;
  const p = on.call(FIND);
  await tick();
  assert.equal(on.screens().length, 1, "turned off mid-session: the next call shows the screen");
  on.click({ cancelled: true });
  await p;
});

/** A Design of #84 with `lines` over the default ones. @param {Record<string, string>} [lines] */
const designCall = (lines = {}) => ({
  op: "design",
  issue: 84,
  lines: { ...LINES, ...lines },
  slices: SLICES,
});
const DESIGN_LINE = "#84 Design: 2 slices approved: answered by your rule";

void test("design rule on: no screen; every slice approved as by a click: the same reply, record and Design and Plan comments; one line to the list and the chat", async () => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  await atDesign(84);
  const on = rig(true, "design");
  const r = await on.call(designCall());
  assert.ok(!isError(r), textOf(r));
  assert.equal(on.screens().length, 0, "no screen shown");
  const ruled = { text: textOf(r), flow: flowJson(), published: on.published };
  assert.match(ruled.text, /The Design of #84 is approved/);
  assert.equal(on.published.length, 1, "the comments were written once");
  assert.deepEqual(
    on.ls.ownerRules.lines.map((l) => l.text),
    [DESIGN_LINE],
  );
  assert.deepEqual(
    on.sent.filter((m) => m.type === "status"),
    [{ type: "status", text: DESIGN_LINE, ownerRule: true }],
  );

  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  await atDesign(84);
  const off = rig(false, "design");
  const p = off.call(designCall());
  await tick();
  assert.equal(off.screens().length, 1, "switch off: the screen shows");
  assert.equal(off.click({ values: { slices: { 1: "approve", 2: "approve" } } }).applied, true);
  const c = await p;
  assert.deepEqual(
    { text: textOf(c), flow: flowJson(), published: off.published },
    ruled,
    "the same as a click",
  );
  assert.deepEqual(off.ls.ownerRules.lines, [], "no line when the owner clicked");
});

for (const [what, lines] of /** @type {const} */ ([
  ["a Not delivered loss", { notDelivered: "the export to CSV" }],
  ["a package: word in External", { external: "package: add dev left-pad@1.3.0" }],
])) {
  void test(`design rule on, ${what}: the screen still shows and no line is written`, async () => {
    rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
    await atDesign(84);
    const on = rig(true, "design");
    const p = on.call(designCall(lines));
    await tick();
    assert.equal(on.screens().length, 1, "the screen shows");
    on.click({ cancelled: true });
    assert.match(textOf(await p), /NOT approved/);
    assert.deepEqual(on.ls.ownerRules.lines, []);
  });
}
