// #345: the publish tool answers STARTED at once and the run goes on in the background on the list
// of running publishes; its result comes later as its own message. Its parts show on the running
// list, `stop: true` and the stop button end it with nothing more run and the issue at Publish, a
// second publish of the same issue is refused from any chat, another issue's is not; the parts card
// opens from Publish. Fake parts on a temp board (GAME_DIR before the dynamic imports).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-publish-runs-");
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { PART_ORDER } = await import("../features/tasks/publish-chain.js");
const { makePublishTool } = await import("./publish-tool.js");
const { publishChips, publishOf, stopPublish } = await import("../core/publish-runs.js");
const { PARTS_ASK_CODE, PARTS_NO_CODE } = await import("./publish-parts.pr.js");
const { askLine } = await import("../cli/security-review.ask.js");

/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** @typedef {import("../features/tasks/publish-chain.js").ChainCtx} ChainCtx */
const NOW = "2026-12-10T10:00:00.000Z";
const HEAD = "a".repeat(40);
const dir = path.join(scratch, ".xenomoon");
const WAYS = /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "none" });

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const task = (/** @type {string} */ issue) => ({ id: `t${issue}`, title: `#${issue} · Publish`, owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow: { issue, at: "publish", triage: 0, fix: 0 } }); // prettier-ignore
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([task("159"), task("160")]));
});

const readers = {
  /** @param {string[]} args */
  gh: (args) =>
    args[0] === "issue"
      ? JSON.stringify({ body: "How far: merged" })
      : JSON.stringify([{ number: 7, title: "fix (#159)", body: "", state: "MERGED", baseRefName: "main", headRefName: "fix/159", headRefOid: HEAD, mergeCommit: { oid: "m".repeat(40) } }]), // prettier-ignore
  git: () => "",
  ways: () => WAYS,
  repo: () => "o/r",
  config: () => null,
};

/** A gate a part waits on until the test opens it. */
function gate() {
  /** @type {(v: PartResult) => void} */ let open = () => {};
  const p = /** @type {Promise<PartResult>} */ (new Promise((r) => (open = r)));
  return { p, open };
}

/** Let the background run move on. */
const tick = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

/**
 * The tool over fake parts for chat `session`: `push` (the first part) runs `push`, every other
 * part goes through and is recorded. @param {{ session?: string, push?: (ctx: ChainCtx) => PartResult | Promise<PartResult>, flow?: import("./publish-tool.js").PublishDeps["flow"] }} [o]
 */
function rig(o = {}) {
  /** @type {string[]} */ const ran = [];
  /** @type {string[]} */ const pushed = [];
  const parts = Object.fromEntries(PART_ORDER.map((name) => [name, { name, run: (/** @type {ChainCtx} */ ctx) => { ran.push(name); return name === "push" && o.push ? o.push(ctx) : { ok: true }; } }])); // prettier-ignore
  /** @type {any} */ (parts.review).done = () => false;
  const deps = { projectDir: scratch, locate: () => ({ worktree: "/w/159", branch: "fix/159", head: HEAD, main: "/w/main" }), readWays: () => WAYS, readHowFar: () => /** @type {const} */ ("merged"), parts, publishDeps: readers, now: () => NOW, ...(o.flow ? { flow: o.flow } : {}) }; // prettier-ignore
  const t = makePublishTool(
    () => {},
    /** @type {any} */ (deps),
    o.session ?? "A",
    (m) => {
      pushed.push(/** @type {{ text: string }[]} */ (m.message.content)[0]?.text ?? "");
    },
  );
  /** @param {Record<string, unknown>} input */
  const call = async (input) => /** @type {{ content: { text: string }[] }} */ (await t.handler(/** @type {any} */ ({ retry: undefined, stop: undefined, ...input }), {})).content[0]?.text ?? ""; // prettier-ignore
  /** Wait until a result message came. */
  const result = async () => {
    for (let i = 0; i < 200 && !pushed.length; i++) await tick();
    return pushed[0] ?? "";
  };
  return { ran, pushed, call, result };
}

const flowOf = (/** @type {string} */ issue) => store.readTasks().find((t) => t.flow?.issue === issue)?.flow; // prettier-ignore

test("the tool answers STARTED at once; the result comes later as its own message and the run leaves the list", async () => {
  const g = gate();
  const r = rig({ push: () => g.p });
  assert.match(await r.call({ issue: 159 }), /^STARTED: the publish of #159 runs in the background\. Its result comes later as its own message/); // prettier-ignore
  assert.ok(publishOf("159"));
  await tick();
  assert.deepEqual(
    publishChips().map((c) => c.desc),
    ["#159: push"],
  ); // the step by name
  assert.deepEqual(r.pushed, []);
  g.open({ ok: true });
  assert.match(await r.result(), /^\[Publish of #159 ended\]\n\nPUBLISHED: #159 is now at Waiting for the proof\./); // prettier-ignore
  assert.equal(publishOf("159"), undefined);
});

test("the running list shows the step by name, then the review's part N of M", async () => {
  const g = gate();
  const r = rig({ push: (ctx) => { /** @type {import("./publish-progress.js").Progress} */ (ctx.progress).count("push", "part 2 of 5"); return g.p; } }); // prettier-ignore
  await r.call({ issue: 159 });
  await tick();
  assert.deepEqual(
    publishChips().map((c) => c.desc),
    ["#159: part 2 of 5"],
  );
  g.open({ ok: true });
  await r.result();
  assert.deepEqual(publishChips(), []);
});

for (const [how, stop] of /** @type {const} */ ([
  ["stop: true", "tool"],
  ["the stop button", "button"],
])) {
  test(`${how} ends the run: no later part runs, nothing saved as blocked, the issue stays at Publish`, async () => {
    const g = gate();
    const r = rig({ push: () => g.p });
    await r.call({ issue: 159 });
    if (stop === "tool")
      assert.match(await r.call({ issue: 159, stop: true }), /^Stopping the publish of #159/); // prettier-ignore
    else assert.equal(stopPublish("159"), true);
    g.open({ ok: true });
    assert.match(await r.result(), /stop/i);
    assert.deepEqual(r.ran, ["push"]);
    assert.equal(flowOf("159")?.at, "publish");
    assert.equal(flowOf("159")?.blocked, undefined);
    assert.equal(publishOf("159"), undefined);
  });
}

test("stop: true for an issue with no running publish says so and stops nothing", async () => {
  assert.equal(await rig().call({ issue: 159, stop: true }), "No publish of #159 is running; nothing was stopped."); // prettier-ignore
});

test("a second publish of the same issue is refused with since when and the part, from this chat and another; another issue runs", async () => {
  const g = gate();
  const a = rig({ session: "A", push: (ctx) => { /** @type {import("./publish-progress.js").Progress} */ (ctx.progress).count("push", "part 1 of 3"); return g.p; } }); // prettier-ignore
  await a.call({ issue: 159 });
  await tick();
  const since = new Date(/** @type {number} */ (publishOf("159")?.since)).toISOString();
  assert.equal(await a.call({ issue: 159 }), `publish refused: the publish of #159 runs already, since ${since}, at part 1 of 3, started from this chat. Its result comes as its own message there. Nothing was run.`); // prettier-ignore
  assert.match(await rig({ session: "B" }).call({ issue: 159 }), /runs already, since .*, at part 1 of 3, started from another chat\./); // prettier-ignore
  const other = rig({ session: "B" });
  assert.match(await other.call({ issue: 160 }), /^STARTED: the publish of #160/);
  assert.match(
    await other.result(),
    /^\[Publish of #160 ended\]\n\n(?![\s\S]*runs already)[\s\S]*\n- push: done\n/,
  ); // its own run, not refused
  g.open({ ok: true });
  await a.result();
  assert.deepEqual(a.ran.filter((n) => n === "push").length, 1);
});

test("the review asks first: the issue waits for the owner from Publish with the parts card in the same move", async () => {
  /** @type {Record<string, unknown>[]} */ const moves = [];
  const flow = (/** @type {Record<string, unknown>} */ op) => (
    moves.push(op),
    { list: store.readTasks() }
  );
  const r = rig({ push: () => ({ blocked: PARTS_ASK_CODE, text: askLine(51, HEAD) }), flow });
  await r.call({ issue: 159 });
  assert.match(await r.result(), /WAITING FOR THE OWNER: the security review of commit a{12} has 51 parts to run/); // prettier-ignore
  assert.deepEqual(moves, [{ op: "flow", issue: "159", to: "waiting-owner", _parts: { parts: 51, commit: HEAD } }]); // prettier-ignore
  assert.equal(flowOf("159")?.blocked, undefined);
});

test("the owner said no for this commit: the issue moves to Ready, not published", async () => {
  /** @type {Record<string, unknown>[]} */ const moves = [];
  const flow = (/** @type {Record<string, unknown>} */ op) => (
    moves.push(op),
    { list: store.readTasks() }
  );
  const r = rig({ push: () => ({ blocked: PARTS_NO_CODE, text: "The owner said not to review" }), flow }); // prettier-ignore
  await r.call({ issue: 159 });
  assert.match(await r.result(), /^\[Publish of #159 ended\]\n\nNOT PUBLISHED: /);
  assert.deepEqual(moves, [{ op: "flow", issue: "159", to: "ready-not-published" }]);
});
