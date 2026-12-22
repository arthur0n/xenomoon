// #112 R11: an agent's question never merges into the open wait card, and a closed wait card
// takes no update that reopens it. Each test drives the real store over a temp project dir.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-wait-reopen-")));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { asked, meant } = await import("./question-test-support.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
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
/** @param {string} id */
const cardJson = (id) => JSON.stringify(board().find((t) => t.id === id));

/** #84 at Build moved into Waiting for the owner by agent "dev": its wait card is open.
 * @returns {Task} */
function held() {
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "84", at: "build", triage: 0, fix: 0 };
  writeFileSync(tasksFile, JSON.stringify([{ id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", flow, created: NOW }])); // prettier-ignore
  assert.equal(store.applyTaskOp({ op: "flow", issue: 84, to: "waiting-owner", why: "The owner must choose.", _by: "dev" }, NOW).error, undefined); // prettier-ignore
  return /** @type {Task} */ (store.openWaitCard(board(), 84));
}

test("an agent question with the open wait card's title and issue is added as its own task; the wait card stays byte-identical", () => {
  const c = held();
  const before = cardJson(c.id);
  const count = board().length;
  store.addQuestion(asked({ question: c.title, options: meant(["design", "drop it"]), agent: "dev", now: NOW, preset: { issue: 84 } })); // prettier-ignore
  assert.equal(cardJson(c.id), before);
  assert.equal(board().length, count + 1);
  const added = board().at(-1);
  assert.equal(added?.title, c.title);
  assert.notEqual(added?.id, c.id);
  assert.equal(added?.wait, undefined);
  assert.equal(store.openWaitCard(board(), 84)?.id, c.id);
});

test("a closed wait card takes no update that reopens it, agent and owner alike; board byte-identical", () => {
  const c = held();
  assert.equal(store.applyTaskOp({ op: "update", id: c.id, answer: "Go on at Build" }, NOW, OWNER).error, undefined); // prettier-ignore
  const before = raw();
  for (const origin of [{}, OWNER])
    for (const status of ["pending", "in_progress"]) {
      const r = store.applyTaskOp({ op: "update", id: c.id, status, _by: "dev" }, NOW, origin);
      assert.match(r.error ?? "", new RegExp(`^op "update" refused: ${c.id} is a closed wait card of #84`), status); // prettier-ignore
      assert.equal(raw(), before, status);
    }
});

test("an ordinary closed question still reopens: the guard is for wait cards only", () => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(tasksFile, "[]");
  const q = /** @type {Task} */ (
    store.addQuestion(asked({ question: "Which colour?", options: meant(["red", "blue"]), agent: "dev", now: NOW })).list[0] // prettier-ignore
  );
  assert.equal(store.applyTaskOp({ op: "update", id: q.id, answer: "red" }, NOW).error, undefined);
  const r = store.applyTaskOp({ op: "update", id: q.id, status: "pending", _by: "dev" }, NOW);
  assert.equal(r.error, undefined);
  assert.equal(board().find((t) => t.id === q.id)?.status, "pending");
});
