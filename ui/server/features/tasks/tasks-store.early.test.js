// #215: op "flow" to "done" before Contract, only while the GitHub issue reads CLOSED on the ISSUES
// repo, checked before the wait; the open wait card closes in the same write. gh is injected
// (publishDeps), never run. GAME_DIR is a temp dir set before the dynamic import.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-store-early-")));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const NOW = "2026-12-19T00:00:00.000Z";
const DONE_OP = { op: "flow", issue: 84, to: "done", _by: "main" };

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
const flowTask = () => board().find((t) => t.kind === "flow");

/** #84 at `flow`, with the open wait card t2 when it waits for the owner. @param {object} flow */
function put(flow) {
  mkdirSync(dir, { recursive: true });
  /** @type {object[]} */
  const list = [{ id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow: { issue: "84", triage: 0, fix: 0, prFix: 0, ...flow } }]; // prettier-ignore
  if ("wait" in flow)
    list.push({ id: "t2", title: "#84 waits", owner: "user", status: "pending", kind: "question", issue: 84, wait: true, options: ["screening"], created: NOW }); // prettier-ignore
  writeFileSync(tasksFile, JSON.stringify(list, null, 2) + "\n");
}

/** Readers of a project whose issues live in alpha-site/issues: #84 is `issues` there and the
 * opposite in the code repo. @param {string} issues @param {string[][]} calls */
const readers = (issues, calls) => ({
  repo: () => ({ code: "alpha-site/code", issues: "alpha-site/issues", form: /** @type {const} */ ("hash") }), // prettier-ignore
  /** @param {string[]} args */
  gh: (args) => {
    calls.push(args);
    const repo = args[args.indexOf("-R") + 1];
    const state = repo === "alpha-site/issues" ? issues : issues === "CLOSED" ? "OPEN" : "CLOSED";
    return JSON.stringify({ state });
  },
});

test("Done from Waiting for the owner (from Screening) with its card open: the card closes in the same write, closedFrom kept, -R is the issues repo", () => {
  put({ at: "waiting-owner", from: "screening", wait: { card: "t2" } });
  /** @type {string[][]} */ const calls = [];
  const r = store.applyTaskOp(DONE_OP, NOW, {}, readers("CLOSED", calls));
  assert.equal(r.error, undefined);
  assert.deepEqual(calls, [["issue", "view", "84", "-R", "alpha-site/issues", "--json", "state"]]);
  const t = flowTask();
  assert.equal(t?.status, "done");
  assert.equal(t?.flow?.at, "done");
  assert.equal(t?.flow?.closedFrom, "screening");
  assert.equal(board().find((x) => x.id === "t2")?.status, "done");
  assert.match(r.info ?? "", /Wait card t2 is closed/);
});

test("Done from Direction while the issue is open on the issues repo (closed in the code repo): refused, names issuekit close, nothing written", () => {
  put({ at: "direction" });
  const before = raw();
  const r = store.applyTaskOp(DONE_OP, NOW, {}, readers("OPEN", []));
  assert.match(r.error ?? "", /^op "flow" refused: #84 is at Direction;.*issue 84 of alpha-site\/issues is OPEN.*`issuekit close 84`/); // prettier-ignore
  assert.equal(raw(), before);
});

test("a gh failure refuses (fails closed), the wait card stays open", () => {
  put({ at: "waiting-owner", from: "direction", wait: { card: "t2" } });
  const before = raw();
  const gh = () => {
    throw new Error("gh: not logged in");
  };
  const r = store.applyTaskOp(DONE_OP, NOW, {}, { ...readers("CLOSED", []), gh });
  assert.match(r.error ?? "", /cannot be read: gh: not logged in.*issuekit close 84/);
  assert.equal(raw(), before);
});

test("the closed check wins over the wait hold: an open issue in the wait is refused by the closed check, not the card", () => {
  put({ at: "waiting-owner", from: "screening", wait: { card: "t2" } });
  const r = store.applyTaskOp(DONE_OP, NOW, {}, readers("OPEN", []));
  assert.match(r.error ?? "", /issuekit close 84/);
  assert.doesNotMatch(r.error ?? "", /owner's answer/);
});

test("a stale wait.card that now names another issue's open flow: the early close goes through, that task is left untouched", () => {
  mkdirSync(dir, { recursive: true });
  const list = [
    { id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow: { issue: "84", triage: 0, fix: 0, prFix: 0, at: "waiting-owner", from: "screening", wait: { card: "t4" } } }, // prettier-ignore
    { id: "t4", title: "#85", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow: { issue: "85", triage: 0, fix: 0, prFix: 0, at: "contract" } }, // prettier-ignore
  ];
  writeFileSync(tasksFile, JSON.stringify(list, null, 2) + "\n");
  const r = store.applyTaskOp(DONE_OP, NOW, {}, readers("CLOSED", []));
  assert.equal(r.error, undefined);
  assert.equal(board().find((x) => x.id === "t1")?.flow?.at, "done");
  const t4 = board().find((x) => x.id === "t4");
  assert.equal(t4?.status, "in_progress");
  assert.equal(t4?.flow?.at, "contract");
  assert.doesNotMatch(r.info ?? "", /Wait card/);
});

test("a project folder that is no git repo, its issues repo set in the settings: the closed check reads that repo, no code repo needed", () => {
  put({ at: "screening" });
  const settings = path.join(dir, "settings.json");
  const github = { user: "alpha-bot", commitEmail: "dev@example.invalid", issuesRepo: "alpha-site/issues" }; // prettier-ignore
  writeFileSync(settings, JSON.stringify({ github }));
  startedOn(settings);
  /** @type {string[][]} */ const calls = [];
  const { gh } = readers("CLOSED", calls);
  /** @param {string} cmd @param {string[]} args */
  const run = (cmd, args) => {
    throw new Error(`no code repo here: ${cmd} ${args.join(" ")}`);
  };
  const r = store.applyTaskOp(DONE_OP, NOW, {}, { gh, run });
  assert.equal(r.error, undefined);
  assert.deepEqual(calls, [["issue", "view", "84", "-R", "alpha-site/issues", "--json", "state"]]);
  assert.equal(flowTask()?.flow?.at, "done");
});

test("Done from a later step reads no gh and is refused as before", () => {
  put({ at: "contract" });
  /** @type {string[][]} */ const calls = [];
  const r = store.applyTaskOp(DONE_OP, NOW, {}, readers("CLOSED", calls));
  assert.match(r.error ?? "", /refused/);
  assert.deepEqual(calls, []);
  assert.equal(flowTask()?.flow?.at, "contract");
});
