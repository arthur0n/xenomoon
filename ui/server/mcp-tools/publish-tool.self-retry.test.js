// #177: a refused push runs again on the next publish call without the owner's retry, its try count
// saved on the blocked record; a push that goes through drops the old push record; an owner's push
// refusal still stops; without the tree the same refusal on the same head is not run again (#190).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-publish-self-retry-");
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { blockedKey } = await import("../features/tasks/flow-blocked.js");
const { PART_ORDER } = await import("../features/tasks/publish-chain.js");
const { publishTool } = await import("./publish-run-test-support.js");

/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
const NOW = "2026-12-16T10:00:00.000Z";
const HEAD = "a".repeat(40);
const dir = path.join(scratch, ".xenomoon");
const board = path.join(dir, "tasks.json");
const WAYS = /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "ci" });
const GONE = { error: "there is no worktree at /w/159", main: "/w/main" };
const REFUSED = { blocked: "push-refused", text: "! [rejected] fix/159 -> fix/159 (fetch first)" };

/** The board with one flow task of #159 at Publish. @param {Record<string, unknown>} [flow] */
function seed(flow = {}) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const f = { issue: "159", at: "publish", triage: 0, fix: 0, ...flow };
  const task = { id: "t1", title: "#159 · Publish", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow: f }; // prettier-ignore
  writeFileSync(board, JSON.stringify([task]));
}
beforeEach(() => {
  seed();
});

const fileFlow = () => /** @type {import("../../lib/types.js").FlowState} */ (store.readTasks()[0]?.flow); // prettier-ignore

/** A tool over fake parts: every part goes through unless `fail` names it.
 * @param {{ fail?: Record<string, PartResult>, during?: Record<string, () => void>, tree?: boolean }} [o] */
function rig(o = {}) {
  /** @type {string[]} */ const ran = [];
  const parts = Object.fromEntries(
    PART_ORDER.map((name) => [name, { name, run: () => (ran.push(name), o.during?.[name]?.(), o.fail?.[name] ?? { ok: true }) }]), // prettier-ignore
  );
  const merged = [{ number: 7, title: "fix (#159)", body: "", state: "MERGED", baseRefName: "main", headRefName: "fix/159", headRefOid: HEAD, mergeCommit: { oid: "m".repeat(40) } }]; // prettier-ignore
  const deps = {
    projectDir: scratch,
    locate: () => (o.tree === false ? GONE : { worktree: "/w/159", branch: "fix/159", head: HEAD, main: "/w/main" }), // prettier-ignore
    readWays: () => WAYS,
    readHowFar: () => /** @type {import("../cli/how-far.js").HowFar} */ ("merged"),
    parts,
    publishDeps: {
      gh: (/** @type {string[]} */ args) => (args[0] === "issue" ? JSON.stringify({ body: "How far: merged" }) : JSON.stringify(merged)), // prettier-ignore
      git: () => "",
      ways: () => WAYS,
      repo: () => "o/r",
      config: () => null,
    },
    adoptRun: async () => ({ code: 0, stdout: "", stderr: "" }), // the git of a merged pull request's review with no tree (#348)
    now: () => NOW,
  };
  const t = publishTool(() => {}, deps);
  /** @param {{ issue: number, retry?: boolean }} input */
  const call = async (input) => {
    const r = await t.handler({ retry: undefined, ...input }, {});
    return /** @type {{ content: { text: string }[] }} */ (r).content[0]?.text ?? "";
  };
  return { ran, call };
}

test("(a) a refused push: try 1 of 2 with no owner retry; the next call, no retry, runs the push again", async () => {
  const first = await rig({ fail: { push: REFUSED } }).call({ issue: 159 });
  assert.match(first, /^BLOCKED at push \(try 1 of 2\): ! \[rejected\] fix\/159 -> fix\/159 \(fetch first\)\. Repair the cause it names, then call publish again; the owner's retry is not needed\.\n- push: failed$/); // prettier-ignore
  assert.doesNotMatch(first, /Tell the owner|Do not retry/);
  assert.deepEqual(fileFlow().blocked, { key: blockedKey({ head: HEAD, code: "push-refused" }), code: "push-refused", text: REFUSED.text, part: "push", at: NOW, tries: 1 }); // prettier-ignore
  const second = rig({ fail: { push: REFUSED } });
  await second.call({ issue: 159 });
  assert.deepEqual(second.ran, ["push"]);
});

test("a second failure saves tries 2 (also push-unread after push-refused); retry: true starts at 1 again", async () => {
  await rig({ fail: { push: REFUSED } }).call({ issue: 159 });
  await rig({ fail: { push: { blocked: "push-unread", text: "push-check printed no push" } } }).call({ issue: 159 }); // prettier-ignore
  assert.equal(fileFlow().blocked?.code, "push-unread");
  assert.equal(fileFlow().blocked?.tries, 2);
  await rig({ fail: { push: REFUSED } }).call({ issue: 159, retry: true });
  assert.equal(fileFlow().blocked?.tries, 1);
});

test("(b) a second failure: STOPPED with the fault line; the third call, no retry, passes and the record is gone", async () => {
  const twoLines = { blocked: "push-refused", text: "To github.com:o/r.git\n! [rejected] fix/159 -> fix/159 (fetch first)" }; // prettier-ignore
  await rig({ fail: { push: twoLines } }).call({ issue: 159 });
  const second = await rig({ fail: { push: twoLines } }).call({ issue: 159 });
  assert.match(second, /^STOPPED at push after 2 failed tries: ! \[rejected\] fix\/159 -> fix\/159 \(fetch first\)\. Tell the owner this one line\. The next publish call runs the push again\.\n- push: failed$/); // prettier-ignore
  assert.equal(fileFlow().blocked?.tries, 2);
  const third = rig();
  assert.match(await third.call({ issue: 159 }), /^PUBLISHED: #159 is now at /);
  assert.equal(third.ran[0], "push");
  // "merged" is the landing point of a route that ends on `go live` (#201): the issue waits for the deploy.
  assert.equal(fileFlow().at, "ready-not-published");
  assert.equal(fileFlow().blocked, undefined);
});

test("(c) the push goes through, a later part stops with no record of its own: the old push record is gone", async () => {
  await rig({ fail: { push: REFUSED } }).call({ issue: 159 });
  const r = rig({ fail: { "ci-wait": { blocked: "paused", text: "paused" } } });
  await r.call({ issue: 159 });
  assert.deepEqual(r.ran, ["push", "pull-request", "review", "ci-wait"]);
  assert.equal(fileFlow().blocked, undefined);
});

test("(c) another call saved its own refusal meanwhile: the passed push does not clear that record", async () => {
  await rig({ fail: { push: REFUSED } }).call({ issue: 159 });
  const other = { key: blockedKey({ head: HEAD, code: "merge-refused" }), code: "merge-refused", text: "policy", part: "merge", at: "2026-12-16T10:05:00.000Z" }; // prettier-ignore
  const saveOther = () => {
    const tasks = store.readTasks();
    const flow = /** @type {Record<string, unknown>} */ (tasks[0]?.flow);
    flow.blocked = other;
    writeFileSync(board, JSON.stringify(tasks));
  };
  const r = rig({ during: { review: saveOther }, fail: { "ci-wait": { blocked: "paused", text: "paused" } } }); // prettier-ignore
  await r.call({ issue: 159 });
  assert.deepEqual(fileFlow().blocked, other);
});

test("(c) the push goes through, a later part blocks: its record replaces it and carries no try count", async () => {
  await rig({ fail: { push: REFUSED } }).call({ issue: 159 });
  await rig({ fail: { merge: { blocked: "merge-refused", text: "policy" } } }).call({ issue: 159 });
  assert.deepEqual(fileFlow().blocked, { key: blockedKey({ head: HEAD, code: "merge-refused" }), code: "merge-refused", text: "policy", part: "merge", at: NOW }); // prettier-ignore
});

test("(d) the owner's push refusal (push-owner) still stops and needs retry: true", async () => {
  const owner = { blocked: "push-owner", text: "PASS: ready for the owner" };
  const first = await rig({ fail: { push: owner } }).call({ issue: 159 });
  assert.match(first, /^BLOCKED at push: PASS: ready for the owner\. Tell the owner this once/);
  assert.equal(fileFlow().blocked?.tries, undefined);
  const again = rig({ fail: { push: owner } });
  assert.match(
    await again.call({ issue: 159 }),
    /^Nothing changed since the last refusal \(push\)/,
  );
  assert.deepEqual(again.ran, []);
  const retried = rig({ fail: { push: owner } });
  await retried.call({ issue: 159, retry: true });
  assert.deepEqual(retried.ran, ["push"]);
});

test("(e) without the tree, the same refusal on the same head: Nothing changed, no part runs (#190)", async () => {
  const left = { blocked: "cleanup-left", text: "branch fix/159 is still on origin" };
  await rig({ tree: false, fail: { cleanup: left } }).call({ issue: 159 });
  assert.equal(fileFlow().blocked?.code, "cleanup-left");
  const before = readFileSync(board, "utf8");
  const again = rig({ tree: false, fail: { cleanup: left } });
  assert.match(await again.call({ issue: 159 }), /^Nothing changed since the last refusal \(cleanup\): branch fix\/159 is still on origin\n/); // prettier-ignore
  assert.deepEqual(again.ran, []);
  assert.equal(readFileSync(board, "utf8"), before);
});
