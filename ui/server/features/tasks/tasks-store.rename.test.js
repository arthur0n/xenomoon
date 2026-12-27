// #283 slice 2: op "flow" with `repo` renames a number-only flow N to x#N, with all that holds N,
// in the one write of its move; a refused move writes nothing. GAME_DIR is one temp workspace of
// repos x, y, z (owner acme, each with its own list), set before the dynamic import; no gh is run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

const WS = realpathSync(testTempDir("xeno-rename-"));
const NAMES = ["x", "y", "z"];
const manifest = { version: 1, repos: NAMES.map((n) => ({ name: n, path: n, remote: `git@github.com:acme/${n}.git` })) }; // prettier-ignore
for (const n of NAMES) mkdirSync(path.join(WS, n), { recursive: true });
mkdirSync(path.join(WS, ".xenomoon"));
writeFileSync(path.join(WS, ".xenomoon", "workspace.json"), JSON.stringify(manifest));
process.env.GAME_DIR = WS;
// Both after GAME_DIR: the server config reads it once, at its first import.
const store = await import("./tasks-store.js");
const { renameIssue } = await import("./tasks-store.rename.js");
const { watchBoardWrites } = await import("./tasks-store.stage.js");
const { sliceReds } = await import("./design-record.js");
const NOW = "2026-12-27T10:00:00.000Z";
// Each test writes its own board first (store.writeTasks), so none reads another's.

/** A flow task of key `issue` at `at`. @param {string} id @param {string} issue @param {string} at
 * @param {Partial<import("../../../lib/types.js").FlowState>} [more] @returns {Task} */
const flowTask = (id, issue, at, more = {}) =>
  /** @type {Task} */ ({
    id,
    title: `${issue.includes("#") ? issue : `#${issue}`} · ${at}`,
    owner: "agent",
    status: at === "done" ? "done" : "in_progress",
    kind: "flow",
    created: "now",
    flow: { issue, at, triage: 0, fix: 0, prFix: 0, v: 2, ...more },
  });

/** Every holder of issue 12, and tasks of 120 and 7 that are not it. @returns {Task[]} */
const holders = () => [
  flowTask("t1", "12", "screening"),
  flowTask("t2", "7", "waiting-issue", { from: "build", waitsFor: "12" }),
  flowTask("t3", "120", "design"),
  /** @type {Task} */ ({ id: "t4", title: "#12 · Waiting for the owner", owner: "user", status: "pending", kind: "question", wait: true, issue: 12, created: "now" }), // prettier-ignore
  /** @type {Task} */ ({ id: "t5", title: "#12: How far?", owner: "user", status: "done", kind: "question", preset: "how-far", repo: "acme/hub", issue: 12, answer: "push", created: "now" }), // prettier-ignore
  /** @type {Task} */ ({ id: "t6", title: "#12: check the logo", owner: "user", status: "pending", issue: 12, created: "now" }), // prettier-ignore
  /** @type {Task} */ ({ id: "t7", title: "#120: other", owner: "user", status: "pending", issue: 120, created: "now" }), // prettier-ignore
  /** @type {Task} */ ({ id: "t8", title: "ship them", owner: "user", status: "pending", kind: "objective", created: "now", tag: { shape: "parallel", limit: 2, issues: [{ issue: 12 }, { issue: 120 }] } }), // prettier-ignore
];

/** The fields of the board that hold an issue, by task id. @param {Task[]} list */
const held = (list) =>
  Object.fromEntries(
    list.map((t) => [t.id, [t.title.split(" · ")[0], t.flow?.issue ?? t.issue, t.flow?.waitsFor, t.repo, t.tag?.issues.map((i) => i.issue)].filter((v) => v !== undefined)]), // prettier-ignore
  );

test("renameIssue: the flow, waitsFor, wait and How far cards (repo = home), ASYNC TODOs and the tag; nothing else", () => {
  const out = held(renameIssue(holders(), { from: "12", to: "x#12", home: "acme/x" }));
  assert.deepEqual(out, {
    t1: ["x#12", "x#12"],
    t2: ["#7", "7", "x#12"],
    t3: ["#120", "120"],
    t4: ["x#12", "x#12"],
    t5: ["x#12: How far?", "x#12", "acme/x"],
    t6: ["x#12: check the logo", "x#12"],
    t7: ["#120: other", 120],
    t8: ["ship them", ["x#12", 120]],
  });
});

test("renameIssue: a Done flow of N (Done's exit reopens it) and a title-only flow are renamed too", () => {
  const legacy = /** @type {Task} */ ({ id: "t2", title: "#12 · Design · triage 0/3 · fix 0/3", owner: "agent", status: "in_progress", kind: "flow", created: "now" }); // prettier-ignore
  const out = renameIssue([flowTask("t1", "12", "done"), legacy], { from: "12", to: "x#12", home: "acme/x" }); // prettier-ignore
  assert.deepEqual(out.map((t) => [t.title.split(" · ")[0], t.flow?.issue, t.flow?.at]), [["x#12", "x#12", "done"], ["x#12", "x#12", "design"]]); // prettier-ignore
});

/** `op` run on a stored `board`: its answer and each board the store wrote to its file during it.
 * @param {Task[]} board @param {Parameters<typeof store.applyTaskOp>[0]} op */
function opOn(board, op) {
  store.writeTasks(board);
  /** @type {Task[][]} */ const writes = [];
  const stop = watchBoardWrites((l) => writes.push(l));
  try {
    return { res: store.applyTaskOp(op, NOW), writes };
  } finally {
    stop();
  }
}

/** Whether any task of `list` holds the key x#12 (a rename was stored). @param {Task[]} list */
const renamed = (list) => JSON.stringify(list).includes("x#12");

test("op flow with repo and a move: ONE write holds the rename and the move; the status line says both", () => {
  const { res, writes } = opOn(holders(), { op: "flow", issue: 12, repo: "x", to: "triage" });
  assert.equal(res.error, undefined);
  assert.match(String(res.info), /^#12 is now x#12 on the board\.\nx#12 /);
  assert.equal(writes.length, 1);
  const out = held(/** @type {Task[]} */ (writes[0]));
  assert.equal(writes[0]?.find((t) => t.id === "t1")?.flow?.at, "triage");
  assert.deepEqual([out.t1?.[1], out.t2?.[2], out.t4?.[1], out.t5?.[2], out.t6?.[1], out.t8?.[1]], ["x#12", "x#12", "x#12", "acme/x", "x#12", ["x#12", 120]]); // prettier-ignore
  assert.deepEqual(store.readTasks(), writes[0]);
});

test("op flow with repo alone: one write of the rename; a refused move writes nothing and is checked on the new key", () => {
  const refused = opOn(holders(), { op: "flow", issue: 12, repo: "x", to: "publish" });
  assert.match(String(refused.res.error), /x#12/);
  assert.deepEqual([refused.writes.length, store.readTasks()], [0, holders()], "nothing written");
  const alone = opOn(holders(), { op: "flow", issue: 12, repo: "x" });
  assert.equal(alone.res.error, undefined);
  assert.equal(alone.res.info, "#12 is now x#12 on the board.");
  assert.equal(alone.writes.length, 1);
  assert.deepEqual(store.readTasks().find((t) => t.id === "t1")?.flow, { ...holders()[0]?.flow, issue: "x#12" }); // prettier-ignore
});

test("finding 1: a refused move that repairs a lost wait card never renames; the card is made on the old key", () => {
  const board = [flowTask("t1", "12", "waiting-owner", { from: "build" })];
  const { res, writes } = opOn(board, { op: "flow", issue: 12, repo: "x", to: "build" });
  assert.match(String(res.error), /refused/);
  assert.equal(writes.length, 1, "the repair, as without repo");
  assert.equal(renamed(store.readTasks()), false, "no rename stored");
  const card = store.readTasks().find((t) => t.wait === true);
  assert.deepEqual([card?.issue, store.readTasks()[0]?.flow?.issue], [12, "12"]);
});

/** A flow of 12 at Build with an approved Design of two slices. @returns {Task[]} */
const atBuild = () => {
  const slices = [1, 2].map((n) => ({ n, title: `Slice ${n}`, text: "do it", done: false }));
  return [flowTask("t1", "12", "build", /** @type {any} */ ({ design: { lines: {}, slices, approvedAt: NOW } }))]; // prettier-ignore
};

test("finding 2: repo with a slice mark (finished or red) is ONE write of the rename and the slice", () => {
  const done = opOn(atBuild(), { op: "flow", issue: 12, repo: "x", slice: 1 });
  assert.equal(done.res.error, undefined, done.res.error);
  assert.equal(done.writes.length, 1);
  const flow = done.writes[0]?.[0]?.flow;
  assert.deepEqual([flow?.issue, flow?.design?.slices[0]?.done], ["x#12", true]);
  const red = opOn(atBuild(), { op: "flow", issue: 12, repo: "x", slice: 2, red: true });
  assert.equal(red.res.error, undefined, red.res.error);
  assert.equal(red.writes.length, 1);
  assert.equal(red.writes[0]?.[0]?.flow?.issue, "x#12");
  assert.equal(sliceReds(/** @type {any} */ (red.writes[0]?.[0]?.flow), 2), 1);
});

test("finding 2: a refused slice mark with repo stores nothing, so nothing is renamed", () => {
  const { res, writes } = opOn(atBuild(), { op: "flow", issue: 12, repo: "x", slice: 9 });
  assert.match(String(res.error), /refused/);
  assert.deepEqual([writes.length, renamed(store.readTasks())], [0, false]);
});

test("a number-only flow keeps its key without repo; a new bare number without repo is refused", () => {
  store.writeTasks(holders());
  assert.equal(store.applyTaskOp({ op: "flow", issue: 12, to: "triage" }, NOW).error, undefined);
  assert.equal(store.readTasks().find((t) => t.id === "t1")?.flow?.issue, "12");
  assert.match(String(store.applyTaskOp({ op: "flow", issue: 99 }, NOW).error), /issue #99 names no repo/); // prettier-ignore
});
