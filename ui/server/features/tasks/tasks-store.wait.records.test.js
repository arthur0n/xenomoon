// #333 slice 2: a change of records waits on its own Yes / No card (op "flow" to waiting-owner with
// `records`): the number of records, the command, the folder, the undo and the trial run. The
// owner's pick goes back to the step and saves recordsYes / recordsNo there; any later move clears
// them. The real store over a temp project.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(testTempDir("xeno-wait-rec-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const settings = path.join(dir, "settings.json");
const W = "waiting-owner";
const NOW = "2026-12-30T00:00:00.000Z";
const REC = { count: 29, trial: "29 rows would change", command: "node fix.js", cwd: scratch, undo: "node fix.js --undo" }; // prettier-ignore

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(settings);
});

/** A board with one open flow task for #84 at `at`, its Design approved. @param {string} at */
function seed(at) {
  mkdirSync(dir, { recursive: true });
  const design = { lines: { db: "records: 29 run: `node fix.js` trial: `node fix.js --dry` undo: `node fix.js --undo`" }, slices: [], approvedAt: NOW }; // prettier-ignore
  const task = { id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: NOW }; // prettier-ignore
  const flow = { issue: "84", at, triage: 0, fix: at === "fix" ? 1 : 0, design };
  writeFileSync(tasksFile, JSON.stringify([{ ...task, flow }], null, 2) + "\n");
}
/** @param {string} to @param {Record<string, unknown>} [more] */
const flow = (to, more = {}) => store.applyTaskOp({ op: "flow", issue: 84, to, why: "The owner must choose.", ...more }, NOW); // prettier-ignore
const raw = () => readFileSync(tasksFile, "utf8");
/** @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(raw()));
  return /** @type {Task[]} */ (parsed);
};
/** @returns {WaitFlow} */
const state = () => /** @type {WaitFlow} */ (board().find((t) => t.kind === "flow")?.flow);
const card = () => store.openWaitCard(board(), 84);
/** The owner's answer on the card. @param {string} text */
function says(text) {
  const c = card();
  assert.ok(c);
  return store.applyTaskOp({ op: "update", id: c.id, answer: text }, NOW, { by: "owner" });
}
const SAVED = { command: REC.command, cwd: REC.cwd };

test("record card: the move with `records` opens '#84: change 29 records?' with the count, command, folder, undo and trial", () => {
  seed("build");
  assert.equal(flow(W, { records: REC }).error, undefined);
  const c = card();
  assert.ok(c);
  assert.equal(c.title, "#84: change 29 records?");
  assert.equal(c.findings, `Records: 29\nCommand: node fix.js\nFolder: ${scratch}\nUndo: node fix.js --undo\nTrial run:\n29 rows would change`); // prettier-ignore
  assert.match(c.why ?? "", /each change of records waits for the owner's yes/);
  assert.deepEqual((c.options ?? []).map((o) => (typeof o === "string" ? o : o.label)), ["Yes, change them", "No"]); // prettier-ignore
});

test("record card: a missing part, another step or move, or a mix with package or accept is refused; nothing changes", () => {
  seed("build");
  const before = raw();
  const { undo: _u, ...noUndo } = REC;
  assert.match(flow(W, { records: noUndo }).error ?? "", /needs count .*missing or empty: undo/);
  assert.match(flow(W, { records: { ...REC, count: "29" } }).error ?? "", /missing or empty: count/); // prettier-ignore
  assert.match(flow("review", { records: REC }).error ?? "", /`records` goes only with a move from Build, Fix or Proof/); // prettier-ignore
  assert.match(flow(W, { records: REC, package: { command: "npm i", cwd: scratch } }).error ?? "", /goes neither with/); // prettier-ignore
  assert.equal(raw(), before);
  seed("fix");
  assert.match(flow(W, { records: REC, accept: true }).error ?? "", /`accept` goes neither with `package`, `adopt` nor `records`/); // prettier-ignore
  seed("design");
  assert.match(flow(W, { records: REC }).error ?? "", /is at design/);
  assert.equal(card(), undefined);
});

test("record card: the owner's Yes saves recordsYes and goes back to the step; a later move clears it", () => {
  seed("proof");
  flow(W, { records: REC });
  assert.equal(says("Yes, change them").error, undefined);
  assert.equal(state().at, "proof");
  assert.deepEqual(state().recordsYes, SAVED);
  assert.equal(state().recordsNo, undefined);
  assert.equal(state().recordsAsk, undefined);
  assert.equal(flow(W).error, undefined);
  assert.equal(state().recordsYes, undefined);
});

test("record card: the owner's No saves recordsNo and goes back to Fix", () => {
  seed("fix");
  flow(W, { records: REC });
  assert.equal(says("No").error, undefined);
  assert.equal(state().at, "fix");
  assert.deepEqual(state().recordsNo, SAVED);
  assert.equal(state().recordsYes, undefined);
});

test("#333 review fix 3: the card opens only for a record change the approved Design names", () => {
  seed("build");
  const before = raw();
  assert.match(flow(W, { records: { ...REC, command: "node other.js" } }).error ?? "", /the approved Design's DB line names no record change run as `node other\.js`/); // prettier-ignore
  assert.match(flow(W, { records: { ...REC, command: "node fix.js && node other.js" } }).error ?? "", /names no record change/); // prettier-ignore
  assert.equal(raw(), before);
  const t = board()[0];
  assert.ok(t?.flow?.design);
  writeFileSync(tasksFile, JSON.stringify([{ ...t, flow: { ...t.flow, design: { ...t.flow.design, approvedAt: undefined } } }])); // prettier-ignore
  assert.match(flow(W, { records: REC }).error ?? "", /the issue has no approved Design/);
  assert.equal(card(), undefined);
});

test("#333 review fix 1: a budget-forced move drops the saved record and package answers; the step changed", async () => {
  const { move } = await import("./flow-machine.js");
  const yes = { command: "node fix.js", cwd: scratch };
  /** @type {WaitFlow} */
  const at = { issue: "84", at: "fix", triage: 0, fix: 3, prFix: 0, fixBy: "code", recordsYes: yes, recordsNo: yes, packageYes: yes, packageNo: yes, recordsAsk: { ...REC }, packageAsk: { ...yes, why: "w", external: "e" } }; // prettier-ignore
  const r = move(at, "fix");
  assert.equal(r.state?.at, W, r.error);
  for (const k of /** @type {const} */ (["recordsYes", "recordsNo", "recordsAsk", "packageYes", "packageNo", "packageAsk"])) assert.equal(r.state?.[k], undefined, k); // prettier-ignore
});

test("record card, built outside the hub: only from Proof; Fix is refused", () => {
  seed("fix");
  writeFileSync(settings, JSON.stringify({ build: "outside" }));
  assert.match(flow(W, { records: REC }).error ?? "", /from Proof \(the project builds outside the hub\)/); // prettier-ignore
  seed("proof");
  assert.equal(flow(W, { records: REC }).error, undefined);
  assert.equal(card()?.title, "#84: change 29 records?");
});

test("record card: its why may name a migration; the schema-change refusal of a plain wait does not apply", () => {
  seed("build");
  const r = flow(W, { records: REC, why: "May I run the migration of records?" });
  assert.equal(r.error, undefined);
});
