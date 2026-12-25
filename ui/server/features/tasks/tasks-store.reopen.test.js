// #232: Done's one exit, to Proof failed, on a failed proof (the Done task kept or gone, the
// objective's done mark cleared), and the reopen of a closed issue placed at a step. gh is
// injected (publishDeps), never run. GAME_DIR is a temp dir set before the dynamic import.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";
import { renderRecord } from "../../../lib/issue-kinds.js";

after(asProjectServer(undefined));

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-store-reopen-")));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const NOW = "2026-12-24T00:00:00.000Z";
const REPO = "alpha-site/issues";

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
const flows = () => board().filter((t) => t.kind === "flow");
const markOf84 = () => board().find((t) => t.kind === "objective")?.tag?.issues[0];

/** The board: an open objective whose tag holds #84 marked done, then `tasks`. @param {object[]} tasks */
function put(tasks) {
  mkdirSync(dir, { recursive: true });
  const aim = { id: "t0", kind: "objective", title: "close #84", owner: "user", status: "in_progress", created: NOW, tag: { shape: "serial", limit: 1, issues: [{ issue: 84, mark: "done" }] } }; // prettier-ignore
  writeFileSync(tasksFile, JSON.stringify([aim, ...tasks], null, 2) + "\n");
}
/** #84's flow task at `at` (Done: status done). @param {string} at */
const flowAt = (at) => ({ id: "t1", title: `#84 · ${at}`, owner: "agent", status: at === "done" ? "done" : "in_progress", kind: "flow", created: NOW, flow: { issue: "84", at, triage: 0, fix: 0, prFix: 0, v: 2 } }); // prettier-ignore

/** A proof comment of `result`. @param {number} id @param {string} result */
const proof = (id, result) => ({
  id,
  body: renderRecord("proof", result === "none" ? { result } : { result, step: "s", expected: "e", shown: "x" }, { issue: 84, repo: REPO }), // prettier-ignore
});

/** Readers of #84 on alpha-site/issues: `state`, the `comments` thread; `fail` names the call that
 * throws ("view", "comments", "reopen"); `slow` adds that many ms to `clock` at each call.
 * @param {{ state?: string, comments?: object[], fail?: string, slow?: number }} [o] */
function github({ state = "CLOSED", comments = [], fail = "", slow = 0 } = {}) {
  /** @type {string[]} */
  const calls = [];
  const issue = { state };
  const clock = { now: 0 };
  return {
    calls,
    issue,
    deps: {
      repo: () => REPO,
      now: () => clock.now,
      /** @param {string[]} args */
      gh: (args) => {
        const name = args[0] === "api" ? "comments" : (args[1] ?? "");
        calls.push(name);
        clock.now += slow;
        if (name === fail) throw new Error("HTTP 502");
        if (name === "reopen") issue.state = "OPEN";
        if (name === "comments") return JSON.stringify([comments]);
        return name === "view" ? JSON.stringify({ state: issue.state }) : "";
      },
    },
  };
}

/** One op through the store. @param {Record<string, unknown>} op @param {ReturnType<typeof github>} gh */
const apply = (op, gh) => store.applyTaskOp(/** @type {any} */ ({ issue: 84, _by: "main", ...op }), NOW, {}, gh.deps); // prettier-ignore
const TO_FAILED = { op: "flow", to: "proof-failed" };

test("Done → Proof failed with the Done task on the board: it opens again at Proof failed, the done mark goes, nothing is reopened", () => {
  put([flowAt("done")]);
  const gh = github({ state: "OPEN", comments: [proof(10, "works"), proof(11, "failed")] });
  const r = apply(TO_FAILED, gh);
  assert.equal(r.error, undefined);
  assert.deepEqual(gh.calls, ["comments"]);
  const [t] = flows();
  assert.equal(flows().length, 1);
  assert.equal(t?.status, "in_progress");
  assert.equal(t?.flow?.at, "proof-failed");
  // The failed proof's laptop notice (#241), raised in the same write.
  assert.equal(t?.flow?.proofRun?.notice?.text, "#84: the proof failed, it goes to Fix. No answer needed."); // prettier-ignore
  assert.deepEqual(markOf84(), { issue: 84 });
  assert.match(r.info ?? "", /^#84 leaves Done for Proof failed: its Done task is open again\.\n#84 is at Proof failed/); // prettier-ignore
});

test("Done → Proof failed with the Done task gone: a new task starts at Proof failed, the done mark goes", () => {
  put([]);
  const r = apply(TO_FAILED, github({ comments: [proof(11, "failed")] }));
  assert.equal(r.error, undefined);
  const [t] = flows();
  assert.equal(t?.status, "in_progress");
  assert.equal(t?.flow?.at, "proof-failed");
  assert.equal(t?.flow?.v, 2);
  assert.deepEqual(markOf84(), { issue: 84 });
  assert.match(r.info ?? "", /a new one starts/);
});

test("Done → Proof failed is refused unless the newest proof says failed; a comment read that fails writes nothing", () => {
  const cases = [
    [[proof(11, "failed"), proof(12, "works")], /it says works/],
    [[proof(11, "none")], /it says none/],
    [[], /the issue has none/],
  ];
  for (const [comments, why] of /** @type {Array<[object[], RegExp]>} */ (cases)) {
    for (const tasks of [[flowAt("done")], []]) {
      put(tasks);
      const before = raw();
      const r = apply(TO_FAILED, github({ comments }));
      assert.match(r.error ?? "", /^op "flow" refused: #84 leaves Done only for Proof failed, and only when its newest proof comment says failed;/); // prettier-ignore
      assert.match(r.error ?? "", why);
      assert.equal(raw(), before);
    }
  }
  put([flowAt("done")]);
  const before = raw();
  const r = apply(TO_FAILED, github({ comments: [proof(11, "failed")], fail: "comments" }));
  assert.match(r.error ?? "", /cannot be read: HTTP 502\. Nothing was written; try again\./);
  assert.equal(raw(), before);
});

test("the sync hold refuses Done's exit and a closed issue's placement before GitHub is read or reopened", () => {
  /** @type {Array<[object[], string]>} */
  const cases = [
    [[flowAt("done")], "proof-failed"],
    [[], "design"],
  ];
  for (const [tasks, to] of cases) {
    put(tasks);
    writeFileSync(path.join(dir, "sync-hold.json"), JSON.stringify({ entries: [] }));
    const before = raw();
    const gh = github({ comments: [proof(11, "failed")] });
    const r = apply({ op: "flow", to }, gh);
    assert.match(r.error ?? "", /^op "flow" refused: the sync hold .* is present/, to);
    assert.deepEqual(gh.calls, [], to);
    assert.equal(raw(), before, to);
  }
});

test("an open title-only flow task at Done leaves only by Done's exit: refused with no failed proof, else Proof failed and the mark cleared", () => {
  const legacy = { id: "t1", title: "#84 · Done · triage 0/2 · fix 0/3", owner: "agent", status: "in_progress", kind: "flow", created: NOW }; // prettier-ignore
  put([legacy]);
  const before = raw();
  const r = apply(TO_FAILED, github({ comments: [proof(11, "works")] }));
  assert.match(r.error ?? "", /^op "flow" refused: #84 leaves Done only for Proof failed.*it says works/); // prettier-ignore
  assert.equal(raw(), before);
  const ok = apply(TO_FAILED, github({ comments: [proof(12, "failed")] }));
  assert.equal(ok.error, undefined);
  assert.equal(flows().length, 1);
  assert.equal(flows()[0]?.flow?.at, "proof-failed");
  assert.equal(flows()[0]?.status, "in_progress");
  assert.deepEqual(markOf84(), { issue: 84 });
});

test("op next on a Done issue names its one exit and the condition, and reads no GitHub", () => {
  put([flowAt("done")]);
  const gh = github();
  const info = apply({ op: "next" }, gh).info ?? "";
  assert.match(info, /^#84 is Done; its flow task is closed\.\nIts one exit: Proof failed \(\{op:"flow", issue:84, to:"proof-failed"\}\), only when the newest proof comment on the issue says failed;/); // prettier-ignore
  assert.deepEqual(gh.calls, []);
});

test("a closed issue placed at a step (first op flow) is reopened first; with no proof record at all it can be placed", () => {
  put([]);
  const gh = github();
  const r = apply({ op: "flow", to: "design" }, gh);
  assert.equal(r.error, undefined);
  assert.deepEqual(gh.calls, ["view", "comments", "reopen"]);
  assert.equal(gh.issue.state, "OPEN");
  assert.equal(flows()[0]?.flow?.at, "design");
  assert.match(r.info ?? "", /^#84 was closed on alpha-site\/issues and is reopened there\.\n#84 placed at Design/); // prettier-ignore
});

test("a closed issue whose newest proof says works or none cannot be placed: refused, not reopened, nothing written", () => {
  for (const result of ["works", "none"]) {
    put([]);
    const before = raw();
    const gh = github({ comments: [proof(10, "failed"), proof(11, result)] });
    const r = apply({ op: "flow", to: "screening" }, gh);
    assert.match(r.error ?? "", new RegExp(`^op "flow" refused: #84 cannot be placed at Screening: it is closed on GitHub and its newest proof says ${result}`)); // prettier-ignore
    assert.ok(!gh.calls.includes("reopen"), result);
    assert.equal(raw(), before);
  }
});

test("the step it already stands at reopens a closed issue and changes nothing on the board; Fix never does", () => {
  put([flowAt("build")]);
  const before = raw();
  const gh = github();
  const r = apply({ op: "flow", to: "build" }, gh);
  assert.equal(r.error, undefined);
  assert.deepEqual(gh.calls, ["view", "comments", "reopen"]);
  assert.equal(raw(), before);
  assert.match(r.info ?? "", /^#84 was closed on alpha-site\/issues and is reopened there\.\n#84 is at Build/); // prettier-ignore
  put([flowAt("fix")]);
  const fix = github();
  apply({ op: "flow", to: "fix" }, fix);
  assert.deepEqual(fix.calls, []);
  assert.equal(fix.issue.state, "CLOSED");
});

test("reads and normal moves never reopen; an open issue placed reads its state only", () => {
  put([flowAt("screening")]);
  const gh = github();
  assert.equal(apply({ op: "flow", to: "triage" }, gh).error, undefined);
  apply({ op: "next" }, gh);
  assert.deepEqual(gh.calls, []);
  put([]);
  const open = github({ state: "OPEN" });
  assert.equal(apply({ op: "flow", to: "design" }, open).error, undefined);
  assert.deepEqual(open.calls, ["view"]);
});

test("GitHub cannot be read, or the reopen fails: the placement is refused, try again, nothing written", () => {
  for (const fail of ["view", "comments", "reopen"]) {
    put([]);
    const before = raw();
    const r = apply({ op: "flow", to: "design" }, github({ fail }));
    assert.match(r.error ?? "", /^op "flow" refused: #84 cannot be placed at Design: its GitHub issue cannot be read or reopened: HTTP 502\. Nothing was written; try again\.$/, fail); // prettier-ignore
    assert.equal(raw(), before, fail);
  }
});

test("a project with no GitHub repo (none in its settings, no git remote) is placed unread", () => {
  put([]);
  /** @type {string[][]} */ const calls = [];
  const deps = { gh: (/** @type {string[]} */ a) => (calls.push(a), "") };
  const r = store.applyTaskOp({ op: "flow", issue: 84, to: "design", _by: "main" }, NOW, {}, deps);
  assert.equal(r.error, undefined);
  assert.deepEqual(calls, []);
  assert.equal(flows()[0]?.flow?.at, "design");
});

test("the 30 s limit: one budget for every call of the move, a slow GitHub stops before the reopen", () => {
  put([]);
  const before = raw();
  const gh = github({ slow: 31_000 });
  const r = apply({ op: "flow", to: "design" }, gh);
  assert.match(r.error ?? "", /GitHub did not answer within 30 s/);
  assert.deepEqual(gh.calls, ["view"]);
  assert.equal(gh.issue.state, "CLOSED");
  assert.equal(raw(), before);
});
