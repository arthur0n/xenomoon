// #240: an agent at Fix asks the owner to accept known problems (op "flow" to waiting-owner with
// `accept: true`, the problems in `why`); the card offers "Go on at Fix" and "Accept". Accept moves
// Fix → Commit with no round counted; Go on at Fix returns to Fix with no round counted. The real
// store over a temp project.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-wait-accept-")));
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});
assert.equal(spawnSync("git", ["init", "-q", "-b", "fix/84-x"], { cwd: scratch }).status, 0);
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { repairWaits } = await import("./tasks-store.wait.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const W = "waiting-owner";
const NOW = "2026-12-24T00:00:00.000Z";
const WHY = "P2: the empty list shows no hint. P3: a log line is noisy.";
const LABELS = ["Go on at Fix", "Accept"];

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
});

/** A board with one open flow task for #84 at `at`. @param {string} at @param {Partial<WaitFlow>} [extra] */
function seed(at, extra = {}) {
  mkdirSync(dir, { recursive: true });
  const task = { id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: NOW }; // prettier-ignore
  const flow = { issue: "84", at, triage: 0, fix: 1, prFix: 0, fixBy: "code", ...extra };
  writeFileSync(tasksFile, JSON.stringify([{ ...task, flow }], null, 2) + "\n");
}
/** @param {string} to @param {Record<string, unknown>} [more] */
const flow = (to, more = {}) =>
  store.applyTaskOp({ op: "flow", issue: 84, to, why: WHY, ...more }, NOW);
const raw = () => readFileSync(tasksFile, "utf8");
/** @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(raw()));
  return /** @type {Task[]} */ (parsed);
};
/** @returns {WaitFlow} */
const state = () => /** @type {WaitFlow} */ (board().find((t) => t.kind === "flow")?.flow);
const card = () => store.openWaitCard(board(), 84);
/** @param {Task | undefined} c */
const labels = (c) => (c?.options ?? []).map((o) => (typeof o === "string" ? o : o.label));
/** The owner's click on `text` of the open card. @param {string} text */
function says(text) {
  const c = card();
  assert.ok(c);
  return store.applyTaskOp({ op: "update", id: c.id, answer: text }, NOW, { by: "owner" });
}

test("accept card: two buttons that say what they do; the why names the problems", () => {
  seed("fix");
  assert.equal(flow(W, { accept: true }).error, undefined);
  const c = card();
  assert.deepEqual(labels(c), LABELS);
  const meanings = (c?.options ?? []).map((o) => (typeof o === "string" ? "" : o.meaning));
  assert.deepEqual(meanings, [
    "the agent fixes these problems, also at fix round three; no new round is counted",
    "these problems are not fixed; the work goes on to Commit as it is",
  ]);
  assert.equal(c?.why, WHY);
  assert.equal(state().acceptKnown, true);
});

test("accept card: Accept moves Fix → Commit, no round counted, the mark dropped", () => {
  seed("fix", { fix: 3 });
  flow(W, { accept: true });
  assert.equal(says("Accept").error, undefined);
  assert.equal(state().at, "commit");
  assert.equal(state().fix, 3);
  assert.equal(state().acceptKnown, undefined);
  assert.equal(card(), undefined);
});

test("accept card: Go on at Fix returns to Fix at round three, no new round", () => {
  seed("fix", { fix: 3 });
  assert.equal(flow(W, { accept: true }).error, undefined);
  assert.equal(state().at, W);
  assert.equal(state().acceptKnown, true);
  assert.deepEqual(labels(card()), LABELS);
  assert.equal(says("Go on at Fix").error, undefined);
  assert.equal(state().at, "fix");
  assert.equal(state().fix, 3);
  assert.equal(state().acceptKnown, undefined);
});

test("accept card: a wait with no mark shows no Accept; the used fix budget card is as before", () => {
  seed("fix");
  flow(W);
  assert.deepEqual(labels(card()), ["Go on at Fix"]);
  seed("fix", { fix: 3 });
  assert.match(flow("fix").error ?? "", /fix budget is used/);
  const c = card();
  assert.deepEqual(labels(c), ["Go on at Fix"]);
  assert.equal(c?.why, "The fix budget is used (3/3); another round needs the owner's word.");
  assert.equal(c?.title, "#84 stopped at Fix. Choose where it goes next.");
});

test("accept: wrong use is refused and nothing moves", () => {
  seed("build");
  const before = raw();
  assert.match(flow(W, { accept: true }).error ?? "", /only on a move from Fix/);
  seed("fix");
  const atFix = raw();
  assert.match(flow("commit", { accept: true }).error ?? "", /only on a move from Fix/);
  assert.match(flow(W, { accept: false }).error ?? "", /only on a move from Fix/);
  const pkg = { command: "npm i -D -E x@1.0.0", cwd: scratch };
  assert.match(flow(W, { accept: true, package: pkg }).error ?? "", /neither with `package`/);
  assert.match(flow(W, { accept: true, adopt: true }).error ?? "", /nor with `adopt`/);
  const long = store.applyTaskOp({ op: "flow", issue: 84, to: W, accept: true, why: "w".repeat(501) }, NOW); // prettier-ignore
  assert.match(long.error ?? "", /has 501 characters \(at most 500\)/);
  assert.equal(raw(), atFix);
  assert.notEqual(before, atFix);
  assert.equal(card(), undefined);
});

test("accept: the early close and the slice mark refuse it too; the board file is unchanged", () => {
  /** Reads the issue as CLOSED on GitHub, no network. @type {import("./publish-check.js").PublishDeps} */
  const closed = { gh: () => JSON.stringify({ state: "CLOSED" }), repo: () => "acme-co/acme-api" }; // prettier-ignore
  seed("screening");
  const atScreening = raw();
  const done = store.applyTaskOp({ op: "flow", issue: 84, to: "done", accept: true }, NOW, {}, closed); // prettier-ignore
  assert.match(done.error ?? "", /only on a move from Fix/);
  assert.equal(raw(), atScreening);
  seed("build", /** @type {any} */ ({ design: { slices: [{ n: 1, title: "the list" }] } }));
  const atBuild = raw();
  const red = store.applyTaskOp({ op: "flow", issue: 84, slice: 1, red: true, accept: true }, NOW);
  assert.match(red.error ?? "", /only on a move from Fix/);
  assert.equal(raw(), atBuild);
});

test("accept card: after a Fix that came from Publish, Accept → Commit, then Commit → Publish with no new commit", () => {
  const sentToFix = { head: "ab12".repeat(10), findings: "## [P2] x" };
  seed("fix", { fix: 0, prFix: 1, fixBy: "pr", sentToFix });
  flow(W, { accept: true });
  assert.equal(says("Accept").error, undefined);
  assert.equal(state().at, "commit");
  assert.equal(state().prFix, 1);
  assert.equal(flow("publish").error, undefined);
  assert.equal(state().at, "publish");
});

test("accept card: a lost card comes back with both buttons and the same why", () => {
  seed("fix");
  flow(W, { accept: true });
  const lost = board().filter((t) => t.kind === "flow");
  const res = repairWaits(lost, NOW, () => ({}));
  const back = res.list.find((t) => t.id === res.cards[0]);
  assert.deepEqual(labels(back), LABELS);
  assert.equal(back?.why, WHY);
});
