// #219: the owner's pick "Go to Proof" on the wait card of an issue waiting from Contract moves the
// same flow task to Proof only when its contract has a real Proof line; "Proof: none" refuses and
// the card stays open. gh is injected (publishDeps), never run. GAME_DIR is a temp dir set before
// the dynamic import.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-proof-only-")));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const NOW = "2026-12-19T00:00:00.000Z";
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
const flowTask = () => board().find((t) => t.kind === "flow");

/** Readers of a project whose issues live in alpha-site/issues; #84's body is `body`.
 * @param {string} body @param {string[][]} calls */
const readers = (body, calls) => ({
  repo: () => ({ code: "alpha-site/code", issues: "alpha-site/issues", form: /** @type {const} */ ("hash") }), // prettier-ignore
  /** @param {string[]} args */
  gh: (args) => {
    calls.push(args);
    return JSON.stringify({ state: "OPEN", body });
  },
});

/** #84 moved from Contract into Waiting for the owner: its card is open. @returns {Task} */
function waitFromContract() {
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "84", at: "contract", triage: 1, fix: 0, prFix: 0 };
  writeFileSync(tasksFile, JSON.stringify([{ id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }]) + "\n"); // prettier-ignore
  assert.equal(store.applyTaskOp({ op: "flow", issue: 84, to: "waiting-owner", why: "The owner must choose.", _by: "main" }, NOW).error, undefined); // prettier-ignore
  return /** @type {Task} */ (store.openWaitCard(board(), 84));
}

const contract = (/** @type {string} */ proof) => `What: a check\nHow far: push, as the owner confirmed\n${proof}\nBusiness rules: "x"`; // prettier-ignore

test("a pick of Go to Proof with Proof: none is refused, the card stays open, the issue stays in the wait", () => {
  const c = waitFromContract();
  const before = raw();
  /** @type {string[][]} */ const calls = [];
  const deps = readers(contract("Proof: none, the owner decided no proof is needed, as the owner confirmed"), calls); // prettier-ignore
  const r = store.applyTaskOp({ op: "update", id: c.id, answer: "Go to Proof" }, NOW, OWNER, deps);
  assert.match(r.error ?? "", /card stays open.*Proof: none/);
  assert.deepEqual(calls, [["issue", "view", "84", "-R", "alpha-site/issues", "--json", "state,body"]]); // prettier-ignore
  assert.equal(raw(), before);
});

for (const line of ["Proof: none", "proof : None."]) {
  test(`a pick of Go to Proof with "${line}" is refused too`, () => {
    const c = waitFromContract();
    const before = raw();
    const r = store.applyTaskOp({ op: "update", id: c.id, answer: "Go to Proof" }, NOW, OWNER, readers(contract(line), [])); // prettier-ignore
    assert.match(r.error ?? "", /Proof: none/);
    assert.equal(raw(), before);
  });
}

test("a pick of Go to Proof with a real Proof line moves the same flow task to Proof, history kept", () => {
  const c = waitFromContract();
  const id = flowTask()?.id;
  const deps = readers(contract("Proof: the page shows the new price, as the owner confirmed"), []); // prettier-ignore
  const r = store.applyTaskOp({ op: "update", id: c.id, answer: "Go to Proof" }, NOW, OWNER, deps);
  assert.equal(r.error, undefined);
  const t = flowTask();
  assert.equal(t?.id, id);
  assert.equal(t?.flow?.at, "proof");
  assert.equal(t?.flow?.triage, 1);
  assert.equal(board().find((x) => x.id === c.id)?.status, "done");
});
