// #151: the store passes each issue's How far stop (the owner's answered "how-far" board
// question, issueStop in flow-objective.js) to the flow rules at every op "flow" and op "next".
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined)); // puts back this run's marker (#140)

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-stop-")));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");

const dir = path.join(scratch, ".xenomoon");
const settingsFile = path.join(dir, "settings.json");
const REPO = "octo-co/app";

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const github = { user: "octo-cat", commitEmail: "dev@example.invalid", issuesRepo: REPO };
  writeFileSync(settingsFile, JSON.stringify({ github }));
  startedOn(settingsFile); // the server as started on it (#140)
});

/** A fake gh: each issue reads OPEN (a first placement reads its state, #232); no network. */
const OPEN = { gh: () => JSON.stringify({ state: "OPEN" }) };

/** The board holds one answered How far question per [issue, answer, repo]. @param {Array<[number, string, string?]>} qs */
function answered(qs) {
  const list = qs.map(([issue, answer, repo = REPO], i) => ({
    id: `q${i + 1}`, kind: "question", status: "done", owner: "user", title: "How far?",
    created: `2026-12-09T00:00:0${i}.000Z`, preset: "how-far", repo, issue, answer,
  })); // prettier-ignore
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify(list));
}
/** Place the issue at Review, then move it to Commit: where it lands, and the line of op "next".
 * @param {string} issue */
function reviewToCommit(issue) {
  const op = (/** @type {Record<string, unknown>} */ o) =>
    store.applyTaskOp(/** @type {any} */ (o), "2026-12-09T01:00:00.000Z", {}, OPEN);
  const placed = op({ op: "flow", issue, to: "review" });
  assert.equal(placed.error, undefined);
  const next = op({ op: "next", issue }).info ?? "";
  const moved = op({ op: "flow", issue, to: "commit" });
  const at = moved.list.find((t) => t.kind === "flow" && t.flow?.issue === issue)?.flow?.at;
  return { at, next };
}

test("an issue whose owner answered no commit: Review → Commit lands in Ready, not committed; the paired issue with no answer goes to Commit", () => {
  answered([[151, "no commit"]]);
  const held = reviewToCommit("151");
  assert.equal(held.at, "ready-not-committed");
  assert.match(held.next, /commit → Ready, not committed/);
  // Pair: no answer for #152 → the move of today.
  const free = reviewToCommit("152");
  assert.equal(free.at, "commit");
  assert.match(free.next, /commit → Commit/);
});

test("only the newest answer of the project's issues repo counts; an answer that is no label holds nothing", () => {
  // #153: newest answer is push (no hold at Commit); #154: answered for another repo; #155: no label.
  answered([[153, "no commit"], [153, "push"], [154, "no commit", "octo-co/other"], [155, "nope"]]); // prettier-ignore
  assert.equal(reviewToCommit("153").at, "commit");
  assert.equal(reviewToCommit("154").at, "commit");
  assert.equal(reviewToCommit("155").at, "commit");
  // Pair: the same no-commit answer in this repo holds.
  answered([[154, "no commit"]]);
  assert.equal(reviewToCommit("154").at, "ready-not-committed");
});

/** Review → Commit → Publish for one issue: where the Publish move lands, and the line of op "next" at Commit.
 * @param {string} issue */
function commitToPublish(issue) {
  const op = (/** @type {Record<string, unknown>} */ o) =>
    store.applyTaskOp(/** @type {any} */ (o), "2026-12-09T01:00:00.000Z", {}, OPEN);
  for (const to of ["review", "commit"])
    assert.equal(op({ op: "flow", issue, to }).error, undefined);
  const next = op({ op: "next", issue }).info ?? "";
  const moved = op({ op: "flow", issue, to: "publish" });
  assert.equal(moved.error, undefined);
  const at = moved.list.find((t) => t.kind === "flow" && t.flow?.issue === issue)?.flow?.at;
  return { at, next };
}

// #278: each move into Contract saves the issue's stop on its flow (howFar): the answered card,
// else the project's default; with neither, or a card still open, the move is refused.
const { issueStop } = await import("./flow-objective.js");

/** The settings with a recorded way of working (push to main) and its default stop, if any.
 * @param {string} [defaultStop] */
function waysWith(defaultStop) {
  const github = { user: "octo-cat", commitEmail: "dev@example.invalid", issuesRepo: REPO };
  const waysOfWorking = { way: "push-to-main", main: "main", goLive: "none", ...(defaultStop ? { defaultStop } : {}) }; // prettier-ignore
  writeFileSync(settingsFile, JSON.stringify({ github, waysOfWorking }));
}

/** Start the issue at Direction, then move it to Contract: the result and the flow's state.
 * @param {string} issue */
function toContract(issue) {
  const op = (/** @type {Record<string, unknown>} */ o) =>
    store.applyTaskOp(/** @type {any} */ (o), "2026-12-26T01:00:00.000Z", {}, OPEN);
  assert.equal(op({ op: "flow", issue, to: "direction" }).error, undefined);
  const res = op({ op: "flow", issue, to: "contract" });
  const flow = store.readTasks().find((t) => t.kind === "flow" && t.flow?.issue === issue)?.flow;
  return { res, flow };
}

test("no card: the move into Contract saves the project's default; a later default change does not move it", () => {
  waysWith("no-commit");
  const { res, flow } = toContract("171");
  assert.equal(res.error, undefined);
  assert.equal(flow?.at, "contract");
  assert.equal(flow?.howFar, "no-commit");
  waysWith("push");
  assert.equal(issueStop(store.readTasks(), 171), "no-commit");
  // Pair: a new issue now saves the new default.
  assert.equal(toContract("172").flow?.howFar, "push");
});

test("the owner's answered card wins over the default, and issueStop reads the saved stop before a newer card", () => {
  waysWith("push");
  answered([[173, "commit"]]);
  assert.equal(toContract("173").flow?.howFar, "commit");
  const list = store.readTasks();
  /** @type {import("../../../lib/types.js").Task} */
  const later = { id: "q9", kind: "question", status: "done", owner: "user", title: "How far?", created: "2026-12-26T09:00:00.000Z", preset: "how-far", repo: REPO, issue: 173, answer: "push" }; // prettier-ignore
  assert.equal(issueStop([...list, later], 173), "commit");
  // Pair: with no saved stop (an issue past Contract before #278) the newest card decides.
  assert.equal(issueStop([later], 173), "push");
});

test("no default and no card: the move is refused naming the default-stop question, nothing moved", () => {
  waysWith();
  const { res, flow } = toContract("174");
  assert.match(res.error ?? "", /no default stop .*kind "default-stop".*Nothing was moved/);
  assert.equal(flow?.at, "direction");
  assert.equal(flow?.howFar, undefined);
});

test("a closed issue placed at Contract with no stop is refused before it is reopened on GitHub", () => {
  waysWith();
  /** @type {string[][]} */ const calls = [];
  const gh = (/** @type {string[]} */ args) => {
    calls.push(args);
    return args.includes("view") ? JSON.stringify({ state: "CLOSED" }) : "[]";
  };
  const res = store.applyTaskOp({ op: "flow", issue: "177", to: "contract" }, "2026-12-26T03:00:00.000Z", {}, { gh }); // prettier-ignore
  assert.match(res.error ?? "", /cannot enter Contract: the project has no default stop/);
  assert.equal(calls.filter((a) => a.includes("reopen")).length, 0);
  // Pair: with a default the same placement reopens it and saves the stop.
  waysWith("push");
  const placed = store.applyTaskOp({ op: "flow", issue: "177", to: "contract" }, "2026-12-26T03:00:00.000Z", {}, { gh }); // prettier-ignore
  assert.equal(placed.error, undefined);
  assert.equal(calls.filter((a) => a.includes("reopen")).length, 1);
  assert.equal(placed.list.find((t) => t.flow?.issue === "177")?.flow?.howFar, "push");
});

test("an issue released back to Contract by the owner's removal of its dependency saves the stop again (the default)", () => {
  const op = (
    /** @type {Record<string, unknown>} */ o,
    /** @type {{ by?: "owner" }} */ origin = {},
  ) => store.applyTaskOp(/** @type {any} */ (o), "2026-12-26T04:00:00.000Z", origin, OPEN);
  waysWith("commit");
  toContract("178");
  assert.equal(op({ op: "flow", issue: "179", to: "direction" }).error, undefined);
  assert.equal(
    op({ op: "flow", issue: "178", to: "waiting-issue", waitsFor: 179 }).error,
    undefined,
  );
  // The stop saved at the first entry is dropped to prove the release saves it again.
  const list = store.readTasks().map((t) => (t.flow?.issue === "178" ? { ...t, flow: { ...t.flow, howFar: undefined } } : t)); // prettier-ignore
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify(list));
  const dep = store.readTasks().find((t) => t.flow?.issue === "179");
  waysWith("push");
  const removed = op({ op: "remove", id: dep?.id }, { by: "owner" });
  const flow = removed.list.find((t) => t.flow?.issue === "178")?.flow;
  assert.equal(flow?.at, "contract");
  assert.equal(flow?.howFar, "push");
});

test("an issue released back to Contract when its dependency, closed on GitHub, is moved to Done saves the default", () => {
  const op = (
    /** @type {Record<string, unknown>} */ o,
    /** @type {{ gh: () => string }} */ deps = OPEN,
  ) => store.applyTaskOp(/** @type {any} */ (o), "2026-12-26T05:00:00.000Z", {}, deps);
  waysWith("commit");
  toContract("180");
  assert.equal(op({ op: "flow", issue: "181", to: "direction" }).error, undefined);
  assert.equal(op({ op: "flow", issue: "180", to: "waiting-issue", waitsFor: 181 }).error, undefined); // prettier-ignore
  const list = store.readTasks().map((t) => (t.flow?.issue === "180" ? { ...t, flow: { ...t.flow, howFar: undefined } } : t)); // prettier-ignore
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify(list));
  waysWith("push");
  const closed = op({ op: "flow", issue: "181", to: "done" }, { gh: () => JSON.stringify({ state: "CLOSED" }) }); // prettier-ignore
  assert.equal(closed.error, undefined);
  const flow = closed.list.find((t) => t.flow?.issue === "180")?.flow;
  assert.equal(flow?.at, "contract");
  assert.equal(flow?.howFar, "push");
});

test("a How far card still open refuses the move, naming the card, even with a default", () => {
  waysWith("push");
  const open = { id: "q1", kind: "question", status: "pending", owner: "user", title: "How far?", created: "2026-12-26T00:00:00.000Z", preset: "how-far", repo: REPO, issue: 175 }; // prettier-ignore
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([open]));
  const { res, flow } = toContract("175");
  assert.match(res.error ?? "", /How far card q1 is open/);
  assert.equal(flow?.at, "direction");
});

test("an issue's flow already past Contract keeps its saved stop through its moves", () => {
  waysWith("no-commit");
  toContract("176");
  // The later moves keep howFar: Review → Commit holds at Ready, not committed.
  const list = store.readTasks().map((t) => (t.flow?.issue === "176" ? { ...t, flow: { ...t.flow, at: "review" } } : t)); // prettier-ignore
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify(list));
  const moved = store.applyTaskOp({ op: "flow", issue: "176", to: "commit" }, "2026-12-26T02:00:00.000Z", {}, OPEN); // prettier-ignore
  const flow = moved.list.find((t) => t.flow?.issue === "176")?.flow;
  assert.equal(flow?.at, "ready-not-committed");
  assert.equal(flow?.howFar, "no-commit");
});

test("an issue whose owner answered commit: Commit → Publish lands in Ready, not published; the paired issue answered push goes to Publish", () => {
  answered([[161, "commit"], [162, "push"]]); // prettier-ignore
  const held = commitToPublish("161");
  assert.equal(held.at, "ready-not-published");
  assert.match(held.next, /publish → Ready, not published/);
  // Pair: push holds nothing at Publish.
  const free = commitToPublish("162");
  assert.equal(free.at, "publish");
  assert.match(free.next, /publish → Publish/);
});
