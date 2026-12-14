// #192: readTasksChecked tells an unreadable board apart from an empty one, and writeTasks replaces
// the board in one rename (writeAtomic). GAME_DIR is a temp dir set before the dynamic import.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-store-read-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");

const dir = path.join(scratch, ".xenomoon");
const board = path.join(dir, "tasks.json");
const T = { id: "t1", title: "one", owner: "user", status: "pending", created: "2026-12-14T00:00:00.000Z" }; // prettier-ignore

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
});
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

test("readTasksChecked: an absent board is readable and empty", () => {
  assert.deepEqual(store.readTasksChecked(), { ok: true, tasks: [] });
});

test("readTasksChecked: a board file reads as its tasks", () => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(board, JSON.stringify([T]));
  assert.deepEqual(store.readTasksChecked(), { ok: true, tasks: [T] });
});

for (const [what, text] of /** @type {Array<[string, string]>} */ ([
  ["corrupt JSON", "[{"],
  ["not an array", "{}"],
  ["empty file", ""],
])) {
  test(`readTasksChecked: ${what} is unreadable; readTasks still reads it as empty`, () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(board, text);
    assert.deepEqual(store.readTasksChecked(), { ok: false });
    assert.deepEqual(store.readTasks(), []);
  });
}

test("readTasksChecked: a board with a null or a non-object entry is unreadable, it does not throw", () => {
  mkdirSync(dir, { recursive: true });
  for (const bad of [null, 3, "t", [T]]) {
    writeFileSync(board, JSON.stringify([T, bad]));
    assert.deepEqual(store.readTasksChecked(), { ok: false }, JSON.stringify(bad));
  }
});

test("writeTasks replaces the board file in one rename: an old link keeps the old board, no temp left", () => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(board, "[]\n");
  const old = path.join(dir, "old-link.json");
  linkSync(board, old); // a write in place would change this link too
  store.writeTasks([/** @type {never} */ (T)]);
  assert.equal(readFileSync(old, "utf8"), "[]\n");
  assert.deepEqual(store.readTasks(), [T]);
  assert.deepEqual(readdirSync(dir).sort(), ["old-link.json", "tasks.json"]);
});
