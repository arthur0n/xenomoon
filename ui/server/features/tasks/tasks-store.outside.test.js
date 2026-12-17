// #191: the store's outside landing (landOutside: one task, update-only, skips a stale read), the
// injected OutsideCheck of op "flow", and the held-records reader. GAME_DIR is a temp project, set
// before the dynamic import.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-store-outside-")));
mkdirSync(path.join(root, ".xenomoon"), { recursive: true });
process.env.GAME_DIR = root;
const store = await import("./tasks-store.js");
const { landOutside } = await import("./tasks-store.outside-land.js");
const { heldMissingAtRef, useOutsideCheck } = await import("./tasks-store.outside.js");
test.after(() => {
  rmSync(root, { recursive: true, force: true });
});

const NOW = "2026-12-17T10:00:00.000Z";
const SHA = "b".repeat(40);
const LAND = { repo: root, ref: "main", sha: SHA, landAfter: undefined };
const COMMIT = { repo: root, ref: "main", sha: SHA };

/** @param {string} id @param {Record<string, unknown>} flow */
const task = (id, flow) => ({ id, title: "#7", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow: { issue: "7", at: "plan", triage: 0, fix: 0, ...flow } }); // prettier-ignore
/** @param {unknown[]} list */
const board = (list) => {
  writeFileSync(path.join(root, ".xenomoon", "tasks.json"), JSON.stringify(list));
};
/** @param {Record<string, unknown>} settings */
const settings = (settings) => {
  writeFileSync(path.join(root, ".xenomoon", "settings.json"), JSON.stringify(settings));
};

test("landOutside moves the one task to Proof with the commit and releases its waiters", () => {
  settings({ build: "outside" });
  board([task("t1", {}), task("t2", { issue: "8", at: "waiting-issue", from: "build", waitsFor: "7" })]); // prettier-ignore
  const r = landOutside({ issue: 7, taskId: "t1", from: "plan", ...LAND });
  assert.ok("list" in r, JSON.stringify(r));
  const [a, b] = store.readTasks();
  assert.deepEqual([a?.flow?.at, a?.flow?.landing, a?.flow?.outside], ["proof", "merged", COMMIT]);
  assert.equal(b?.flow?.at, "build");
});

test("landOutside skips a task whose landAfter changed since the evidence was checked (also absent vs set)", () => {
  settings({ build: "outside" });
  const LATER = "2026-12-17T12:00:00.000Z";
  board([task("t1", { landAfter: LATER })]);
  const land = (/** @type {string | undefined} */ landAfter) => landOutside({ issue: 7, taskId: "t1", from: "plan", ...COMMIT, landAfter }); // prettier-ignore
  assert.match(String(Reflect.get(land(NOW), "skipped")), /newer attempt/);
  assert.match(String(Reflect.get(land(undefined), "skipped")), /newer attempt/);
  board([task("t1", {})]);
  assert.match(String(Reflect.get(land(NOW), "skipped")), /newer attempt/);
  assert.equal(store.readTasks()[0]?.flow?.at, "plan");
  board([task("t1", { landAfter: LATER })]);
  assert.ok("list" in land(LATER));
  assert.equal(store.readTasks()[0]?.flow?.at, "proof");
});

test("landOutside skips a task that is gone, replaced or moved on, and never starts a flow", () => {
  settings({});
  board([]);
  assert.match(String(Reflect.get(landOutside({ issue: 7, taskId: "t1", from: "plan", ...LAND }), "skipped")), /no open flow task/); // prettier-ignore
  assert.deepEqual(store.readTasks(), []);
  board([task("t3", {})]);
  assert.match(String(Reflect.get(landOutside({ issue: 7, taskId: "t1", from: "plan", ...LAND }), "skipped")), /is t3 now/); // prettier-ignore
  board([task("t1", { at: "review" })]);
  assert.match(String(Reflect.get(landOutside({ issue: 7, taskId: "t1", from: "plan", ...LAND }), "skipped")), /at review now/); // prettier-ignore
  assert.equal(store.readTasks()[0]?.flow?.at, "review");
});

test("landOutside leaves Build only in a project built outside the hub", () => {
  settings({});
  board([task("t1", { at: "build" })]);
  assert.match(String(Reflect.get(landOutside({ issue: 7, taskId: "t1", from: "build", ...LAND }), "skipped")), /not built outside/); // prettier-ignore
  settings({ build: "outside" });
  assert.ok("list" in landOutside({ issue: 7, taskId: "t1", from: "build", ...LAND }));
  assert.equal(store.readTasks()[0]?.flow?.at, "proof");
});

test("landOutside leaves Plan only in a project built outside the hub; Ready, not published in every project", () => {
  settings({});
  board([task("t1", {})]);
  assert.match(String(Reflect.get(landOutside({ issue: 7, taskId: "t1", from: "plan", ...LAND }), "skipped")), /at Plan and the project is not built outside/); // prettier-ignore
  assert.equal(store.readTasks()[0]?.flow?.at, "plan");
  board([task("t1", { at: "ready-not-published" })]);
  assert.ok("list" in landOutside({ issue: 7, taskId: "t1", from: "ready-not-published", ...LAND })); // prettier-ignore
  assert.equal(store.readTasks()[0]?.flow?.at, "proof");
});

test("op flow: Plan → Proof is refused until an OutsideCheck is handed in, then passes", () => {
  settings({ build: "outside" });
  board([task("t1", {})]);
  const op = { op: "flow", issue: 7, to: "proof" };
  assert.match(String(store.applyTaskOp(op, NOW).error), /no outside landing check/);
  useOutsideCheck(() => ({ ready: true, outside: COMMIT }));
  try {
    assert.equal(store.applyTaskOp(op, NOW).error, undefined);
    assert.deepEqual(store.readTasks()[0]?.flow?.outside, COMMIT);
  } finally {
    useOutsideCheck(undefined);
  }
});

test("op flow: in a hub-built project Plan → Proof is refused even with a passing check", () => {
  settings({});
  board([task("t1", {})]);
  useOutsideCheck(() => ({ ready: true, outside: COMMIT }));
  try {
    const r = store.applyTaskOp({ op: "flow", issue: 7, to: "proof" }, NOW);
    assert.match(String(r.error), /Plan → Proof is only for a project built outside the hub/);
    assert.equal(store.readTasks()[0]?.flow?.at, "plan");
  } finally {
    useOutsideCheck(undefined);
  }
});

test("op flow: an outside Build refuses Waiting for the owner", () => {
  settings({ build: "outside" });
  board([task("t1", { at: "build" })]);
  const r = store.applyTaskOp({ op: "flow", issue: 7, to: "waiting-owner" }, NOW);
  assert.match(String(r.error), /waits for its commit on main/);
});

test("heldMissingAtRef asks <sha>:docs/library/<kind>/<slug>.md in the landed repo, with no issue worktree", () => {
  const held = [
    { kind: /** @type {const} */ ("decisions"), slug: "a", description: "", sections: {} },
    { kind: /** @type {const} */ ("decisions"), slug: "b", description: "", sections: {} },
  ];
  const state = { issue: "7", at: "proof", triage: 0, fix: 0, held, outside: COMMIT };
  /** @type {string[]} */
  const asked = [];
  const missing = heldMissingAtRef(state, {
    hasObject: (repo, spec) => (asked.push(`${repo} ${spec}`), spec.endsWith("/a.md")),
  });
  assert.deepEqual(missing, ["decisions/b"]);
  assert.deepEqual(asked, [`${root} ${SHA}:docs/library/decisions/a.md`, `${root} ${SHA}:docs/library/decisions/b.md`]); // prettier-ignore
});

test("heldMissingAtRef with two repos (#198): a record held for alpha-site is looked for in alpha-site's commit only", () => {
  const app = path.join(root, "alpha-app");
  const site = path.join(root, "alpha-site");
  const SITE_SHA = "d".repeat(40);
  const outside = [
    { repo: app, ref: "main", sha: SHA },
    { repo: site, ref: "main", sha: SITE_SHA },
  ];
  const rec = { kind: /** @type {const} */ ("decisions"), slug: "s", description: "", sections: {}, repo: "alpha-site" }; // prettier-ignore
  const plain = { ...rec, slug: "p", repo: undefined };
  const state = { issue: "7", at: "proof", triage: 0, fix: 0, held: [rec, plain], outside };
  const dirOf = (/** @type {string} */ n) => path.join(root, n);
  /** @param {string} where the commit that holds every file */
  const inOnly = (where) => heldMissingAtRef(state, { dirOf, repoCount: () => 2, hasObject: (_r, spec) => spec.startsWith(`${where}:`) }); // prettier-ignore
  assert.deepEqual(inOnly(SITE_SHA), []);
  assert.deepEqual(inOnly(SHA), ["decisions/s"]);
});

test("heldMissingAtRef in a one-repo project (#198): a record's repo is ignored, the landed commit is asked", () => {
  const rec = { kind: /** @type {const} */ ("decisions"), slug: "r", description: "", sections: {}, repo: "app" }; // prettier-ignore
  const state = { issue: "7", at: "proof", triage: 0, fix: 0, held: [rec], outside: COMMIT };
  const missing = heldMissingAtRef(state, { hasObject: (repo, spec) => repo === root && spec === `${SHA}:docs/library/decisions/r.md` }); // prettier-ignore
  assert.deepEqual(missing, []);
});

test("an old single outside record reads as a list of one; one commit is stored as a single record", async () => {
  const { outsideList, outsideRecord } = await import("./flow-task.outside.js");
  assert.deepEqual(outsideList({ outside: COMMIT }), [COMMIT]);
  assert.deepEqual(outsideList({}), []);
  assert.deepEqual(outsideRecord([COMMIT]), COMMIT);
  assert.deepEqual(outsideRecord([COMMIT, COMMIT]), [COMMIT, COMMIT]);
});
