// #179 slice 4: a worker's package change opens the owner's yes/no wait card (op "flow" to
// waiting-owner with `package`); the owner's pick goes back to the step and saves packageYes /
// packageNo there, any later move clears them. The real store over a temp project that is a git
// checkout on the branch of #84, so the card's why and External line come from the gates' rule.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-wait-pkg-")));
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});
assert.equal(spawnSync("git", ["init", "-q", "-b", "fix/84-x"], { cwd: scratch }).status, 0);
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const W = "waiting-owner";
const NOW = "2026-12-16T00:00:00.000Z";
const EXTERNAL = "node:fs; package: add dev left-pad@1.3.0";
const CMD = "npm i -D -E right-pad@1.0.0";
const PKG = { command: CMD, cwd: scratch };

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
});

/** A board with one open flow task for #84 at `at`, its Design approved. @param {string} at
 * @param {Partial<WaitFlow>} [extra] */
function seed(at, extra = {}) {
  mkdirSync(dir, { recursive: true });
  const design = { lines: { external: EXTERNAL }, slices: [], approvedAt: NOW };
  const task = { id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: NOW }; // prettier-ignore
  const flow = { issue: "84", at, triage: 0, fix: at === "fix" ? 1 : 0, design, ...extra };
  writeFileSync(tasksFile, JSON.stringify([{ ...task, flow }], null, 2) + "\n");
}
/** @param {string} to @param {unknown} [pkg] */
const flow = (to, pkg) =>
  store.applyTaskOp({ op: "flow", issue: 84, to, why: "The owner must choose.", ...(pkg === undefined ? {} : { package: pkg }) }, NOW); // prettier-ignore
const raw = () => readFileSync(tasksFile, "utf8");
/** @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(raw()));
  return /** @type {Task[]} */ (parsed);
};
/** @returns {WaitFlow} */
const state = () => /** @type {WaitFlow} */ (board().find((t) => t.kind === "flow")?.flow);
const card = () => store.openWaitCard(board(), 84);
/** An answer on the card: the owner's (the page's task_update) or an agent's. @param {string} text
 * @param {boolean} [owner] */
function says(text, owner = true) {
  const c = card();
  assert.ok(c);
  return store.applyTaskOp({ op: "update", id: c.id, answer: text }, NOW, owner ? { by: "owner" } : {}); // prettier-ignore
}

test("package card: the move with `package` opens a card with the command, why, External line and two options", () => {
  seed("build");
  const r = flow(W, PKG);
  assert.equal(r.error, undefined);
  const c = card();
  assert.ok(c);
  assert.match(c.title, /^#84 asks for a package change the approved Design does not name \(from Build\)/); // prettier-ignore
  assert.match(c.findings ?? "", new RegExp(`^Command: ${CMD}\\nWhy it does not match: .+\\nThe Design's External line: node:fs; package: add dev left-pad@1\\.3\\.0\\nFolder: ${scratch}$`)); // prettier-ignore
  assert.deepEqual((c.options ?? []).map((o) => (typeof o === "string" ? o : o.label)), ["Yes, run it", "No"]); // prettier-ignore
  assert.deepEqual({ command: state().packageAsk?.command, cwd: state().packageAsk?.cwd }, PKG);
});

test("package card: refused on another move, from another step, or with an empty command or folder", () => {
  seed("build");
  const before = raw();
  assert.match(
    flow("review", PKG).error ?? "",
    /`package` goes only with a move from Build or Fix/,
  );
  assert.match(flow(W, { command: " ", cwd: scratch }).error ?? "", /needs the exact `command`/);
  assert.match(flow(W, { command: CMD, cwd: "" }).error ?? "", /needs the exact `command`/);
  assert.equal(raw(), before);
  seed("design");
  assert.match(flow(W, PKG).error ?? "", /is at design/);
  assert.equal(card(), undefined);
});

test("package card: the owner's Yes saves packageYes and goes back to Build; a later move clears it", () => {
  seed("build");
  flow(W, PKG);
  assert.equal(says("Yes, run it").error, undefined);
  assert.equal(state().at, "build");
  assert.deepEqual(state().packageYes, PKG);
  assert.equal(state().packageNo, undefined);
  assert.equal(state().packageAsk, undefined);
  assert.equal(flow(W).error, undefined);
  assert.equal(state().packageYes, undefined);
});

test("package card: the owner's No saves packageNo and goes back to Fix", () => {
  seed("fix");
  flow(W, PKG);
  assert.equal(says("No").error, undefined);
  assert.equal(state().at, "fix");
  assert.deepEqual(state().packageNo, PKG);
  assert.equal(state().packageYes, undefined);
});

test("package card: an agent's answer is refused; nothing changes", () => {
  seed("build");
  flow(W, PKG);
  const before = raw();
  assert.match(says("Yes, run it", false).error ?? "", /only the owner's answer on it closes it/);
  assert.equal(raw(), before);
  assert.equal(state().at, W);
});

test("package card: an old task with no package fields waits as before", () => {
  seed("build");
  flow(W);
  const c = card();
  assert.deepEqual((c?.options ?? []).map((o) => (typeof o === "string" ? o : o.label)), ["Go on at Build", "Back to Design"]); // prettier-ignore
  assert.equal(c?.findings, undefined);
  assert.equal(says("Go on at Build").error, undefined);
  assert.equal(state().packageYes, undefined);
  assert.equal(state().packageNo, undefined);
});
