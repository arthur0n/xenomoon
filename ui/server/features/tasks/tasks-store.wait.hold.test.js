// #112 R11e: the open wait card takes no change but the owner's answer, the bulk closers and the
// pruner skip it, and a wait whose card was lost gets a fresh one, so an issue held in Waiting for
// the owner always has a card to answer. Each test drives the real store over a temp project dir.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";
import { optionLabel } from "../../../lib/question-preset.js";

after(asProjectServer(undefined));

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-wait-hold-")));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const NOW = "2026-12-09T00:00:00.000Z";
const OWNER = /** @type {const} */ ({ by: "owner" });

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
});

const raw = () => readFileSync(tasksFile, "utf8");
/** @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(raw()));
  return /** @type {Task[]} */ (parsed);
};
/** @param {Task[]} list */
const put = (list) => {
  writeFileSync(tasksFile, JSON.stringify(list, null, 2) + "\n");
};
/** @returns {WaitFlow} */
const state = () => /** @type {WaitFlow} */ (board().find((t) => t.kind === "flow")?.flow);
const card = () => store.openWaitCard(board(), 84);

/** #84 at Build moved into Waiting for the owner by agent "dev": its wait card is open.
 * @returns {Task} */
function held() {
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "84", at: "build", triage: 0, fix: 0 };
  put([{ id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", flow, created: NOW }]); // prettier-ignore
  assert.equal(store.applyTaskOp({ op: "flow", issue: 84, to: "waiting-owner", why: "The owner must choose.", _by: "dev" }, NOW).error, undefined); // prettier-ignore
  return /** @type {Task} */ (card());
}

/** The owner's click on option "Go on at Build" of the open card: that pick is the move out of the wait (#153). */
function ownerPicksAndMoves() {
  const c = /** @type {Task} */ (card());
  assert.equal(store.applyTaskOp({ op: "update", id: c.id, answer: "Go on at Build" }, NOW, OWNER).error, undefined); // prettier-ignore
  assert.equal(board().find((t) => t.id === c.id)?.status, "done");
  assert.equal(state().at, "build");
  assert.equal(state().wait, undefined);
}

test("the open wait card takes no change but the owner's answer: every other update and remove is refused, agent and owner alike; board byte-identical", () => {
  const c = held();
  const before = raw();
  const changes = [
    { owner: "agent" },
    { kind: "task" },
    { issue: 85 },
    { options: ["design"] },
    { wait: false },
    { title: "renamed" },
    { note: "a note" },
    { status: "in_progress" },
    { status: "done" },
  ];
  const ops = [
    ...changes.map((f) => ({ op: "update", id: c.id, ...f })),
    { op: "remove", id: c.id },
  ];
  for (const origin of [{}, OWNER])
    for (const op of ops) {
      const r = store.applyTaskOp({ ...op, _by: "dev" }, NOW, origin);
      assert.match(r.error ?? "", new RegExp(`^op "${op.op}" refused: ${c.id} is the open wait card of #84`), JSON.stringify(op)); // prettier-ignore
      assert.equal(raw(), before, JSON.stringify(op));
    }
  ownerPicksAndMoves();
});

test("the finding's path is closed: update owner agent, then complete_open, leaves the card open and the owner's pick releases the issue", () => {
  const c = held();
  const before = raw();
  assert.match(store.applyTaskOp({ op: "update", id: c.id, owner: "agent", _by: "dev" }, NOW).error ?? "", /open wait card/); // prettier-ignore
  store.closeOpenAgentTasks("dev");
  store.closeOpenAgentTasks();
  assert.equal(store.pruneDoneTasks(), null);
  assert.equal(raw(), before);
  ownerPicksAndMoves();
});

test("the bulk closers and the pruner skip a card a wait still names, even one taken from the owner (an older board)", () => {
  const c = held();
  put(board().map((t) => (t.id === c.id ? { ...t, owner: /** @type {const} */ ("agent") } : t)));
  const before = raw();
  store.closeOpenAgentTasks("dev");
  store.closeOpenByAgent("dev");
  store.closeOpenAgentTasks();
  assert.equal(store.closeStragglerTasks(new Set(), false), null);
  assert.equal(raw(), before);
  put(board().map((t) => (t.id === c.id ? { ...t, status: /** @type {const} */ ("done") } : t)));
  assert.equal(store.pruneDoneTasks(), null);
  assert.ok(board().some((t) => t.id === c.id));
});

test("repair: a wait whose card was closed without an answer gets a fresh card on the next write; the owner's pick on it releases the issue", () => {
  const old = held();
  put(board().map((t) => (t.id === old.id ? { ...t, status: /** @type {const} */ ("done") } : t)));
  assert.equal(card(), undefined, "no answerable card: the issue is held without one");
  assert.equal(store.applyTaskOp({ op: "add", title: "scratch", _by: "dev" }, NOW).error, undefined); // prettier-ignore
  const fresh = card();
  assert.ok(fresh);
  assert.notEqual(fresh.id, old.id);
  assert.equal(fresh.status, "pending");
  assert.equal(fresh.owner, "user");
  assert.deepEqual(state().wait, { card: fresh.id });
  ownerPicksAndMoves();
});

test("repair: a wait whose card is missing gets a fresh card on the refused move, which names it; the owner's pick on it releases the issue", () => {
  const old = held();
  put(board().filter((t) => t.id !== old.id));
  const r = store.applyTaskOp({ op: "flow", issue: 84, to: "build" }, NOW);
  const fresh = card();
  assert.ok(fresh);
  assert.equal(fresh.status, "pending");
  assert.match(r.error ?? "", new RegExp(`Card ${fresh.id} is open now\\.$`));
  assert.equal(state().wait?.card, fresh.id);
  ownerPicksAndMoves();
});

test("#269: a plain wait whose why asks a database yes is refused with the rule; nothing moves and no card opens; a fact why moves", () => {
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "84", at: "build", triage: 0, fix: 0 };
  put([{ id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", flow, created: NOW }]); // prettier-ignore
  const before = raw();
  const why = "May I apply the database migration? I need your approval.";
  const r = store.applyTaskOp({ op: "flow", issue: 84, to: "waiting-owner", why, _by: "dev" }, NOW); // prettier-ignore
  assert.match(r.error ?? "", /^op "flow" refused: .*the owner's yes to the Design covers it, and only CI applies it, never by hand/); // prettier-ignore
  assert.equal(raw(), before);
  const fact = "Which database host holds the staging data?";
  assert.equal(store.applyTaskOp({ op: "flow", issue: 84, to: "waiting-owner", why: fact, _by: "dev" }, NOW).error, undefined); // prettier-ignore
  assert.equal(card()?.why, fact);
});

/** A board where a legacy child board was merged in: flow t3 of #85 names card t4, and the t4 that
 * survived is the open wait card of #84 (flow t1). @returns {Task[]} */
function mergedBoard() {
  mkdirSync(dir, { recursive: true });
  const wait = (/** @type {string} */ issue) => ({ issue, at: "waiting-owner", from: "build", triage: 0, fix: 0, wait: { card: "t4" } }); // prettier-ignore
  return [
    { id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", flow: wait("84"), created: NOW }, // prettier-ignore
    { id: "t3", title: "#85", owner: "agent", status: "in_progress", kind: "flow", flow: wait("85"), created: NOW }, // prettier-ignore
    { id: "t4", title: "#84 waits", owner: "user", status: "pending", kind: "question", issue: 84, wait: true, options: ["build"], created: NOW }, // prettier-ignore
  ];
}
/** The stored flow of `issue`. @param {string} issue @returns {WaitFlow | undefined} */
const flowOf = (issue) => /** @type {WaitFlow | undefined} */ (board().find((t) => t.kind === "flow" && t.flow?.issue === issue)?.flow); // prettier-ignore

test("a named card of another issue is no wait card of the flow: #85 has none until the repair opens its own", () => {
  put(mergedBoard());
  assert.equal(store.openWaitCard(board(), 85), undefined);
  assert.equal(store.openWaitCard(board(), 84)?.id, "t4");
});

test("repair on a merged board: #85 gets its own open card, and the owner's pick on it releases #85 only", () => {
  put(mergedBoard());
  assert.equal(store.applyTaskOp({ op: "add", title: "scratch", _by: "dev" }, NOW).error, undefined); // prettier-ignore
  const fresh = store.openWaitCard(board(), 85);
  assert.ok(fresh);
  assert.notEqual(fresh.id, "t4");
  assert.equal(fresh.issue, 85);
  assert.equal(flowOf("85")?.wait?.card, fresh.id);
  assert.equal(store.openWaitCard(board(), 84)?.id, "t4");
  const pick = optionLabel(fresh.options?.[0] ?? "");
  assert.equal(store.applyTaskOp({ op: "update", id: fresh.id, answer: pick }, NOW, OWNER).error, undefined); // prettier-ignore
  assert.equal(flowOf("85")?.at, "build", "the pick moved #85");
  assert.equal(flowOf("84")?.wait?.answered, undefined);
  assert.equal(board().find((t) => t.id === "t4")?.status, "pending");
  assert.equal(store.openWaitCard(board(), 84)?.id, "t4");
});
