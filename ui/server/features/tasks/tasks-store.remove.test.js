// The owner's removal card (#296) in the store: one card for every issue, one Yes removes them all
// in one write, No or typed words remove nothing, a card that no longer shows the board removes
// nothing, a removed issue stays off until op "restart". GAME_DIR is a temp dir; no GitHub.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-remove-");
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { meant } = await import("./question-test-support.js");
const { NO, YES, openRemoval } = await import("./tasks-store.remove.js");
const { inBuild } = await import("../../mcp-tools/task-tool-test-support.js");

/** @typedef {import("../../../lib/types.js").Task} Task */

const NOW = "2026-12-28T10:00:00Z";
const OWNER = /** @type {const} */ ({ by: "owner" });

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

/** One op through the store, refused ops failing the test. @param {Record<string, unknown>} op */
function run(op) {
  const res = store.applyTaskOp(/** @type {any} */ ({ _by: "main", ...op }), NOW);
  assert.equal(res.error, undefined, res.error);
  return res;
}

/** Open flow tasks by issue. @param {Task[]} [list] */
const flows = (list = store.readTasks()) =>
  list.filter((t) => t.kind === "flow" && t.status !== "done").map((t) => t.flow?.issue);

/** File the removal card of `keys` as the ask tool does. @param {string[]} keys */
function fileCard(keys) {
  const res = openRemoval(store.readTasks(), keys, { agent: "main", askedBy: "s1", now: NOW });
  if ("error" in res) throw new Error(res.error);
  store.writeTasks(res.list);
  return res;
}

/** The task with `id`. @param {string} id */
const task = (id) => store.readTasks().find((t) => t.id === id);

/** The owner's answer on card `id`. @param {string} id @param {string} answer @param {boolean} [typed] */
const answer = (id, answer, typed) =>
  store.applyTaskOp({ op: "update", id, answer, ...(typed ? { typed } : {}) }, NOW, OWNER);

/** A call of the tasks tool's flow op, its text back (inBuild's shape). @param {Record<string, unknown>} op */
const call = async (op) => {
  const res = store.applyTaskOp(/** @type {any} */ ({ _by: "main", ...op }), NOW);
  return [res.error, res.info].filter(Boolean).join("\n");
};

test("Yes removes every named issue in one write, at any step; the card names step and loss", async () => {
  await inBuild(call, 84);
  run({ op: "flow", issue: 85 });
  run({ op: "objective", title: "close", tag: { shape: "parallel", limit: 2, issues: [84, 85] } });
  const { card, off } = fileCard(["84", "85", "99"]);
  assert.deepEqual(off, ["99"]);
  const shown = task(card)?.removal?.text ?? "";
  assert.match(shown, /#84 at Build: deletes its place in the flow, the approved Design and its slices \(0 of 2 finished\)\./); // prettier-ignore
  assert.match(
    shown,
    /#85 at Screening: deletes its place in the flow; it has no approved Design\./,
  );
  assert.doesNotMatch(shown, /#99/);
  const res = answer(card, YES);
  assert.equal(res.error, undefined);
  assert.equal(res.removal?.outcome, "removed");
  assert.deepEqual(flows(), []);
  const done = task(card);
  assert.equal(done?.status, "done");
  assert.deepEqual(done?.removal?.removed, ["84", "85"]);
  assert.match(done?.removal?.outcome ?? "", /Removed from the board: #84, #85\. Their GitHub issues stay open\./); // prettier-ignore
  // Each removed issue is dropped in the goal, so it is not offered again.
  const goal = store.readTasks().find((t) => t.kind === "objective");
  assert.deepEqual(goal?.tag?.issues, [{ issue: 84, mark: "dropped" }, { issue: 85, mark: "dropped" }]); // prettier-ignore
  // The record is in the board file, so a restart of the server does not forget it.
  /** @type {unknown} */
  const parsed = JSON.parse(readFileSync(path.join(scratch, ".xenomoon", "tasks.json"), "utf8"));
  const file = /** @type {Task[]} */ (parsed);
  assert.deepEqual(file.find((t) => t.id === card)?.removal?.removed, ["84", "85"]);
});

test("No, and typed words even when they read Yes, remove nothing", () => {
  run({ op: "flow", issue: 84 });
  const first = fileCard(["84"]).card;
  assert.equal(answer(first, YES, true).removal?.outcome, "kept");
  assert.equal(task(first)?.other, YES);
  assert.deepEqual(flows(), ["84"]);
  const second = fileCard(["84"]).card;
  assert.equal(answer(second, NO).removal?.outcome, "kept");
  assert.equal(task(second)?.answer, NO);
  assert.deepEqual(flows(), ["84"]);
});

test("a waiting issue that stays goes on, and the card says so before the click", () => {
  run({ op: "flow", issue: 84 });
  run({ op: "flow", issue: 86 });
  run({ op: "flow", issue: 86, to: "waiting-issue", waitsFor: 84 });
  const { card } = fileCard(["84"]);
  assert.match(task(card)?.removal?.text ?? "", /Goes on after the removal: #86 goes on at Screening\./); // prettier-ignore
  answer(card, YES);
  assert.equal(store.readTasks().find((t) => t.flow?.issue === "86")?.flow?.at, "screening");
});

for (const order of [
  ["84", "85"],
  ["85", "84"],
]) {
  test(`a removed issue that waited on another removed issue is never said to go on (${order.join(", ")})`, () => {
    run({ op: "flow", issue: 84 });
    run({ op: "flow", issue: 85 });
    run({ op: "flow", issue: 85, to: "waiting-issue", waitsFor: 84 });
    const { card } = fileCard(order);
    assert.doesNotMatch(task(card)?.removal?.text ?? "", /#85 goes on/);
    assert.match(task(card)?.removal?.text ?? "", /No waiting issue goes on\./);
    const res = answer(card, YES);
    assert.doesNotMatch(res.info ?? "", /#85 goes on/);
    assert.deepEqual(flows(), []);
  });
}

test("its open wait card and its unanswered How far close with it; other questions stay", () => {
  run({ op: "flow", issue: 84 });
  run({ op: "flow", issue: 84, to: "waiting-owner", why: "The owner holds the test account." });
  const wait = store.readTasks().find((t) => t.wait === true)?.id ?? "";
  const ask = (/** @type {number} */ n, /** @type {string} */ q) =>
    store.addQuestion({ question: q, options: meant(["To proof"]), agent: "main", now: NOW, preset: { preset: "how-far", repo: "acme/x", issue: n }, why: "The stop is the owner's." }); // prettier-ignore
  ask(84, "How far does #84 go?");
  ask(85, "How far does #85 go?");
  run({ op: "flow", issue: 85 });
  const howFar84 = store.readTasks().find((t) => t.title === "How far does #84 go?")?.id ?? "";
  const howFar85 = store.readTasks().find((t) => t.title === "How far does #85 go?")?.id ?? "";
  // No keeps both open.
  answer(fileCard(["84"]).card, NO);
  assert.equal(task(howFar84)?.status, "pending");
  assert.equal(task(wait)?.status, "pending");
  const res = answer(fileCard(["84"]).card, YES);
  assert.equal(task(wait)?.status, "done");
  assert.equal(task(wait)?.answer, undefined);
  assert.equal(task(howFar84)?.status, "done");
  assert.equal(task(howFar84)?.answer, undefined);
  assert.equal(task(howFar85)?.status, "pending");
  assert.match(res.info ?? "", new RegExp(`Closed with them: ${wait}, ${howFar84}\\.`));
});

test("an answered How far of a removed issue is not touched", () => {
  run({ op: "flow", issue: 84 });
  store.addQuestion({ question: "How far does #84 go?", options: [{ label: "To proof", meaning: "goes to proof" }], agent: "main", now: NOW, preset: { preset: "how-far", repo: "acme/x", issue: 84 }, why: "The stop is the owner's." }); // prettier-ignore
  const id = store.readTasks().find((t) => t.preset === "how-far")?.id ?? "";
  store.applyTaskOp({ op: "update", id, answer: "To proof" }, NOW, OWNER);
  const before = JSON.stringify(task(id));
  answer(fileCard(["84"]).card, YES);
  assert.equal(JSON.stringify(task(id)), before);
});

test("a changed board: Yes removes nothing, the card closes and a new one shows the new facts", () => {
  run({ op: "flow", issue: 84 });
  run({ op: "flow", issue: 85 });
  const { card } = fileCard(["84", "85"]);
  run({ op: "flow", issue: 84, to: "triage" });
  const res = answer(card, YES);
  assert.equal(res.error, undefined);
  assert.equal(res.removal?.outcome, "stale");
  assert.deepEqual(flows(), ["84", "85"]);
  const fresh = res.removal?.card ?? "";
  assert.notEqual(fresh, card);
  assert.match(fresh, /^rm-[0-9a-f-]{36}$/);
  assert.equal(task(card)?.status, "done");
  assert.match(task(card)?.note ?? "", new RegExp(`Nothing was removed\\. Card ${fresh} shows`));
  assert.match(task(fresh)?.removal?.text ?? "", /#84 at Triage/);
  assert.equal(task(fresh)?.askedBy, "s1");
  assert.equal(answer(fresh, YES).removal?.outcome, "removed");
  assert.deepEqual(flows(), []);
});

test("an old, replaced or unknown card removes nothing and says so; a card id is never reused", () => {
  run({ op: "flow", issue: 84 });
  const old = fileCard(["84"]).card;
  const next = fileCard(["84"]).card;
  assert.notEqual(old, next);
  assert.equal(task(old)?.status, "done");
  assert.match(task(old)?.note ?? "", /replaced this card\. Nothing was removed\./);
  assert.match(answer(old, YES).error ?? "", new RegExp(`answer refused: ${old} is closed; nothing was removed\\.`)); // prettier-ignore
  assert.deepEqual(flows(), ["84"]);
  assert.match(answer("rm-gone", YES).error ?? "", /answer refused: rm-gone is no removal card on this board; nothing was removed\./); // prettier-ignore
  assert.deepEqual(flows(), ["84"]);
});

test("30 issues: every one is on the card, none cut", () => {
  const keys = Array.from({ length: 30 }, (_, i) => String(100 + i));
  for (const k of keys) run({ op: "flow", issue: Number(k) });
  const text = task(fileCard(keys).card)?.removal?.text ?? "";
  for (const k of keys) assert.match(text, new RegExp(`#${k} at Screening`));
  answer(store.readTasks().find((t) => t.status !== "done" && t.preset === "remove-issues")?.id ?? "", YES); // prettier-ignore
  assert.deepEqual(flows(), []);
});

test("a removal card refuses the owner's x and every agent edit", () => {
  run({ op: "flow", issue: 84 });
  const { card } = fileCard(["84"]);
  assert.match(store.applyTaskOp({ op: "remove", id: card }, NOW, OWNER).error ?? "", /is a removal card/); // prettier-ignore
  assert.match(store.applyTaskOp({ op: "update", id: card, answer: YES, _by: "main" }, NOW).error ?? "", /is a removal card/); // prettier-ignore
  answer(card, YES);
  assert.match(store.applyTaskOp({ op: "remove", id: card }, NOW, OWNER).error ?? "", /is a removal card/); // prettier-ignore
  assert.ok(task(card));
});

test("a late move of a removed issue is refused and makes no row; restart starts it from zero", () => {
  run({ op: "flow", issue: 84 });
  run({ op: "objective", title: "close", tag: { shape: "parallel", limit: 1, issues: [84] } });
  const { card } = fileCard(["84"]);
  answer(card, YES);
  const late = store.applyTaskOp({ op: "flow", issue: 84, to: "triage", _by: "dev" }, NOW);
  assert.match(late.error ?? "", new RegExp(`op "flow" refused: #84 was removed from the board by the owner \\(card ${card}\\)\\. Stop all work on #84 now`)); // prettier-ignore
  assert.match(late.error ?? "", /\{op:"restart", issue:84\}/);
  assert.equal(store.readTasks().filter((t) => t.kind === "flow").length, 0);
  assert.match(store.applyTaskOp({ op: "restart", issue: 85, _by: "main" }, NOW).error ?? "", /op "restart" refused: #85 was not removed/); // prettier-ignore
  const res = run({ op: "restart", issue: 84 });
  assert.match(res.info ?? "", /^#84 is at Screening/);
  assert.deepEqual(flows(), ["84"]);
  assert.deepEqual(task(card)?.removal?.removed, []);
  assert.deepEqual(task(card)?.removal?.restarted, ["84"]);
  const goal = store.readTasks().find((t) => t.kind === "objective");
  assert.deepEqual(goal?.tag?.issues, [{ issue: 84 }]);
  run({ op: "flow", issue: 84, to: "triage" }); // moves as any open issue again
});

test("a helper, foreground or background, is refused restart and nothing is cleared", () => {
  run({ op: "flow", issue: 84 });
  run({ op: "objective", title: "close", tag: { shape: "parallel", limit: 1, issues: [84] } });
  const { card } = fileCard(["84"]);
  answer(card, YES);
  const before = JSON.stringify(store.readTasks());
  for (const by of ["xenomoon:dev", "background", undefined]) {
    const res = store.applyTaskOp({ op: "restart", issue: 84, ...(by ? { _by: by } : {}) }, NOW);
    assert.match(res.error ?? "", /op "restart" refused: Only the orchestrator starts a removed issue again/, String(by)); // prettier-ignore
    assert.equal(JSON.stringify(store.readTasks()), before);
  }
  assert.deepEqual(task(card)?.removal?.removed, ["84"]);
});

test("a newer order with no issue on the board still closes the earlier card: its Yes removes nothing", () => {
  run({ op: "flow", issue: 84 });
  const { card } = fileCard(["84"]);
  const res = openRemoval(store.readTasks(), ["99"], { agent: "main", askedBy: "s1", now: NOW });
  assert.match("error" in res ? res.error : "", /no open flow on this board for #99/);
  store.writeTasks(res.list);
  assert.equal(task(card)?.status, "done");
  assert.match(answer(card, YES).error ?? "", /is closed; nothing was removed/);
  assert.deepEqual(flows(), ["84"]);
});
