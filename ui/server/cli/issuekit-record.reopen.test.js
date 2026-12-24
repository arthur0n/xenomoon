// #232: `issuekit record <N> --kind proof` with result failed on a closed issue reopens it on
// GitHub FIRST, then writes the comment; the printed move to Proof failed is one the board allows.
// A fake gh answers every call; no test reaches gh or the network. Each project is a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { cmdRecord } from "./issuekit-record.js";
import { reopenForProof } from "./issuekit-record.proof.js";
import { projectTasksFile } from "../../lib/project-paths.js";
import { allowedMoves } from "../features/tasks/flow-machine.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */

const ok = (/** @type {unknown} */ v) => ({ status: 0, out: JSON.stringify(v), err: "" });
const FAILED = { result: "failed", step: "s", expected: "e", shown: "x" };

/** A fake gh: issue octo/app#7 in `state`; `fail` names the call that answers HTTP 500
 * ("view", "reopen" or "post"). @param {{ state?: string, fail?: string }} [o] */
function fakeGh({ state = "CLOSED", fail = "" } = {}) {
  /** @type {string[]} */
  const calls = [];
  const issue = { state };
  /** @param {string[]} args @returns {RunResult} */
  const gh = (args) => {
    const name = args[0] === "issue" ? args[1] : args.includes("POST") ? "post" : "read";
    calls.push(name ?? "");
    if (name === fail) return { status: 1, out: "", err: "HTTP 500" };
    if (name === "view") return ok({ state: issue.state });
    if (name === "reopen") {
      issue.state = "OPEN";
      return { status: 0, out: "", err: "" };
    }
    if (name === "post") return ok({ id: 901 });
    return ok([[]]);
  };
  return { gh, calls, issue };
}

/** A temp project, with `tasks` on its board when given. @param {object[]} [tasks] */
function project(tasks) {
  const dir = mkdtempSync(path.join(tmpdir(), "record-reopen-"));
  if (tasks) {
    const file = projectTasksFile(dir);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(tasks));
  }
  return dir;
}

/** A flow task of #7 at `at` (`status` done for Done). @param {string} at */
const flowAt = (at) => ({
  id: "t1",
  kind: "flow",
  title: "#7",
  owner: "agent",
  status: at === "done" ? "done" : "in_progress",
  created: "2026-12-01T00:00:00.000Z",
  flow: { issue: "7", at, triage: 0, fix: 0, prFix: 0 },
});

/** Runs the command; the printed lines, or the refusal. @param {ReturnType<typeof fakeGh>} fake
 * @param {string} cwd @param {unknown} [fields] */
function record(fake, cwd, fields = FAILED) {
  /** @type {string[]} */
  const lines = [];
  try {
    cmdRecord(["7"], { kind: "proof", "from-file": "-", repo: "octo/app" }, {
      gh: fake.gh,
      cwd,
      now: new Date("2026-12-24T10:00:00Z"),
      log: (l) => lines.push(l),
      readInput: () => JSON.stringify(fields),
    }); // prettier-ignore
  } catch (e) {
    return { error: /** @type {Error} */ (e).message, lines };
  }
  return { lines };
}

test("a failed proof on a closed issue: the issue is reopened first, then the comment is written, and the line says so", () => {
  const fake = fakeGh();
  const r = record(fake, project([flowAt("done")]));
  assert.equal(r.error, undefined);
  assert.deepEqual(fake.calls, ["view", "reopen", "post"]);
  assert.equal(fake.issue.state, "OPEN");
  assert.match(r.lines[0] ?? "", /^recorded proof #7: created comment 901; the issue was closed and is reopened on GitHub; next: move #7 from Done to Proof failed with \{op:"flow", issue:7, to:"proof-failed"\}$/); // prettier-ignore
});

test("a failed proof on an open issue reopens nothing; works reads no state at all", () => {
  const open = fakeGh({ state: "OPEN" });
  assert.equal(record(open, project([flowAt("proof")])).error, undefined);
  assert.deepEqual(open.calls, ["view", "post"]);
  const works = fakeGh();
  const r = record(works, project(), { result: "works", step: "s", expected: "e", shown: "x" });
  assert.equal(r.error, undefined);
  assert.deepEqual(works.calls, ["post"]);
  assert.equal(works.issue.state, "CLOSED");
});

test("GitHub cannot be read, or the reopen fails: nothing is written and the reply says try again", () => {
  for (const fail of ["view", "reopen"]) {
    const fake = fakeGh({ fail });
    const r = record(fake, project());
    assert.match(r.error ?? "", /octo\/app#7 could not be read or reopened \(HTTP 500\)\. Nothing was written; try again\./, fail); // prettier-ignore
    assert.ok(!fake.calls.includes("post"), fail);
    assert.deepEqual(r.lines, [], fail);
  }
});

test("the comment fails after the reopen: the error says the issue was reopened and to run it again", () => {
  const fake = fakeGh({ fail: "post" });
  const r = record(fake, project());
  assert.deepEqual(fake.calls, ["view", "reopen", "post"]);
  assert.match(r.error ?? "", /^record proof #7: octo\/app#7 was reopened, but the proof was not written: .*Run the same command again\.$/); // prettier-ignore
  // The second run finds it open, reopens nothing and writes the comment.
  const again = fakeGh({ state: fake.issue.state });
  assert.equal(record(again, project()).error, undefined);
  assert.deepEqual(again.calls, ["view", "post"]);
});

test("the printed move is one the flow machine allows; from a step that has none, the line says where the issue is", () => {
  const cases = /** @type {const} */ ([
    ["proof", true],
    ["done", true],
    ["build", false],
    ["waiting-proof", false],
  ]);
  for (const [at, named] of cases) {
    const line = record(fakeGh(), project([flowAt(at)])).lines[0] ?? "";
    const state = flowAt(at).flow;
    assert.equal(allowedMoves(state).includes("proof-failed"), named, at);
    if (named) assert.match(line, /next: move #7 from (Proof|Done) to Proof failed/, at);
    else assert.match(line, /; #7 is at (Build|Waiting for the proof) on the board, and Proof failed is no move from there\.$/, at); // prettier-ignore
  }
  // No flow task on the board (it left after Done): a new task starts at Proof failed.
  assert.match(record(fakeGh(), project()).lines[0] ?? "", /next: move #7 from no flow on the board to Proof failed/); // prettier-ignore
});

test("a title-only flow task is read from its title, as the tasks tool reads it: at Build no move is named, at Done the exit is", () => {
  const legacy = (/** @type {string} */ at, /** @type {string} */ status) => ({ id: "t1", kind: "flow", title: `#7 · ${at} · triage 0/2 · fix 0/3`, owner: "agent", status, created: "2026-12-01T00:00:00.000Z" }); // prettier-ignore
  const build = record(fakeGh(), project([legacy("Build", "in_progress")])).lines[0] ?? "";
  assert.match(build, /; #7 is at Build on the board, and Proof failed is no move from there\.$/);
  const done = record(fakeGh(), project([legacy("Done", "done")])).lines[0] ?? "";
  assert.match(done, /next: move #7 from Done to Proof failed/);
});

test("the 30 s limit: a GitHub that answers the state read too late gets no reopen call, and nothing is written", () => {
  let clock = 0;
  const fake = fakeGh();
  /** @param {string[]} args @param {{ timeout?: number }} [opts] */
  const slow = (args, opts) => {
    assert.ok((opts?.timeout ?? 0) > 0 && (opts?.timeout ?? 0) <= 30_000);
    clock += 31_000;
    return fake.gh(args);
  };
  assert.throws(() => reopenForProof("proof", FAILED, "octo/app", "7", slow, () => clock), /did not answer within 30 s.*Nothing was written; try again/); // prettier-ignore
  assert.deepEqual(fake.calls, ["view"]);
  assert.equal(fake.issue.state, "CLOSED");
});
