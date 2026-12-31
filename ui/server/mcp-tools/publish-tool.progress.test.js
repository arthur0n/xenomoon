// #200: the publish tool's live line over fake parts on a temp board: one stage line per part that
// runs, in order, then done; done also after a crash or a throw; never before the awaited run ends.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-publish-progress-");
process.env.GAME_DIR = scratch;
const { PART_ORDER } = await import("../features/tasks/publish-chain.js");
const { publishTool } = await import("./publish-run-test-support.js");
const { makeProgress } = await import("./publish-progress.js");

/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** @typedef {import("../features/tasks/publish-chain.js").ChainPart} ChainPart */
const NOW = "2026-12-10T10:00:00.000Z";
const HEAD = "a".repeat(40);
const dir = path.join(scratch, ".xenomoon");
const WAYS = /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "none" });
const LIVE = /** @type {const} */ ({ ...WAYS, goLive: "ci" });
const GONE = { error: "there is no worktree at /w/159", main: "/w/main" };

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "159", at: "publish", triage: 0, fix: 0 };
  const task = { id: "t1", title: "#159 · Publish", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([task]));
});

/** Publish check readers: How far merged, the pull request merged. */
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

/**
 * A tool over fake parts (each goes through unless `run` names it) and a progress over a still clock.
 * @param {{ run?: Record<string, () => PartResult | Promise<PartResult>>,
 *   locate?: typeof import("../cli/issue-tree.js").locateIssueTree,
 *   ways?: import("../../lib/ways-of-working.js").WaysOfWorking, howFar?: string,
 *   landed?: PartResult, flow?: () => never }} [o] */
function rig(o = {}) {
  /** @type {{ type: string, phase?: string, text?: string }[]} */ const sent = [];
  /** @type {Partial<Record<string, ChainPart>>} */
  const parts = Object.fromEntries(PART_ORDER.map((name) => [name, { name, run: o.run?.[name] ?? (() => ({ ok: true })) }])); // prettier-ignore
  // With no tree a review passed on the merged commit (#348): no review runs there.
  /** @type {any} */ (parts.review).done = (/** @type {Record<string, unknown>} */ ctx) => ctx.worktree === ctx.mainDir; // prettier-ignore
  if (o.landed) parts["deploy-landed"] = { name: "deploy-landed", run: () => /** @type {PartResult} */ (o.landed) }; // prettier-ignore
  const deps = {
    projectDir: scratch,
    locate: o.locate ?? (() => ({ worktree: "/w/159", branch: "fix/159", head: HEAD, main: "/w/main" })), // prettier-ignore
    readWays: () => o.ways ?? WAYS,
    readHowFar: () => /** @type {import("../cli/how-far.js").HowFar} */ (o.howFar ?? "merged"),
    parts,
    publishDeps: readers,
    now: () => NOW,
    ...(o.flow ? { flow: o.flow } : {}),
    progress: (/** @type {(m: import("../../lib/types.js").OutMsg) => void} */ send) => makeProgress({ send, now: () => 0, every: () => 0, stop: () => {}, runId: "r" }), // prettier-ignore
  };
  const t = publishTool((m) => void sent.push(/** @type {(typeof sent)[number]} */ (m)), deps);
  const handler = () => t.handler({ issue: 159, retry: undefined }, {});
  /** The live lines as "phase text". */
  const lines = () => sent.filter((m) => m.type === "extAgent").map((m) => `${m.phase} ${m.text}`);
  return { handler, lines };
}

/** @param {unknown} r */
const textOf = (r) => /** @type {{ content: { text: string }[] }} */ (r).content[0]?.text;

test("a full run: one line per part in stage order, then done; the answer text is unchanged", async () => {
  const r = rig();
  const out = textOf(await r.handler());
  assert.ok(String(out).startsWith("PUBLISHED: #159 is now at Waiting for the proof.\n- push: done\n- pull-request: done\n- review: done\n- ci-wait: done\n- merge: done\n- cleanup: done\nStart the proof now: #159 "), out); // prettier-ignore
  assert.deepEqual(r.lines(), ["start push: 0 s", "progress pull-request: 0 s", "progress review: 0 s", "progress ci-wait: 0 s", "progress merge: 0 s", "progress cleanup: 0 s", "done done: 0 s"]); // prettier-ignore
});

test("the deploy-landed part names its stage after the chain", async () => {
  const r = rig({ ways: LIVE, howFar: "merged", landed: { ok: true } });
  await r.handler();
  assert.deepEqual(r.lines().slice(-2), ["progress deploy-landed: 0 s", "done done: 0 s"]);
});

test("a part that crashes: the line still ends with done", async () => {
  const r = rig({ run: { review: () => { throw new Error("boom"); } } }); // prettier-ignore
  assert.match(textOf(await r.handler()) ?? "", /^BLOCKED at review: boom\./);
  assert.deepEqual(r.lines(), ["start push: 0 s", "progress pull-request: 0 s", "progress review: 0 s", "done done: 0 s"]); // prettier-ignore
});

test("publish itself throws after a part ran: done is sent in the finally, the throw is its result (#345)", async () => {
  const r = rig({ flow: () => { throw new Error("store down"); } }); // prettier-ignore
  assert.match(textOf(await r.handler()) ?? "", /^publish of #159 failed: store down\./);
  assert.equal(r.lines().at(-1), "done done: 0 s");
});

test("no tree: a part that never resolves keeps the line open, no early done", async () => {
  const r = rig({ locate: () => GONE, ways: LIVE, howFar: "live", run: { cleanup: () => new Promise(() => {}) } }); // prettier-ignore
  void r.handler();
  for (let i = 0; i < 20; i++) await new Promise((res) => setImmediate(res));
  assert.deepEqual(r.lines(), ["start deploy-check: 0 s", "progress cleanup: 0 s"]);
});

test("refused before any part runs: no line at all", async () => {
  const r = rig({ locate: () => ({ error: "there is no worktree at /w/159" }) });
  assert.match(textOf(await r.handler()) ?? "", /^publish refused:/);
  assert.deepEqual(r.lines(), []);
});
