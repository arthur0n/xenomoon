// #165: runCompanion's AbortSignal kills the companion and the run comes back as a failed run
// (non-zero code), as any non-zero exit does. The child is a fake; nothing is spawned.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-codex-run-"));
const { runCompanion, taskArgs } = await import("./codex-tool.run.js");

/** A fake child: kill() records the signal and closes with no exit code, as a killed process does. */
function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    killed: /** @type {string[]} */ ([]),
    /** @param {string} sig */
    kill(sig) {
      child.killed.push(sig);
      queueMicrotask(() => child.emit("close", null));
      return true;
    },
  });
  return child;
}

const opts = { cwd: "/snap", capMs: 60_000, verb: "judging" };
/** @typedef {typeof import("node:child_process").spawn} Spawn */
/** @param {ReturnType<typeof fakeChild>} child @returns {Spawn} */
const spawnOf = (child) => /** @type {Spawn} */ (/** @type {unknown} */ (() => child));

void test("an abort kills the companion and the run resolves as a failed run", async () => {
  const child = fakeChild();
  const ac = new AbortController();
  const spawn = spawnOf(child);
  const p = runCompanion(["task"], () => {}, "r1", { ...opts, signal: ac.signal, spawn });
  child.stdout.emit("data", "partial");
  ac.abort();
  const r = await p;
  assert.deepEqual(child.killed, ["SIGKILL"]);
  assert.equal(r.code, 1);
  assert.equal(r.stdout, "partial");
  assert.match(r.stderr, /aborted/);
});

void test("a signal already aborted kills the companion at once", async () => {
  const child = fakeChild();
  const ac = new AbortController();
  ac.abort();
  const r = await runCompanion(["task"], () => {}, "r1", { ...opts, signal: ac.signal, spawn: spawnOf(child) }); // prettier-ignore
  assert.deepEqual(child.killed, ["SIGKILL"]);
  assert.notEqual(r.code, 0);
});

void test("without an abort a run resolves with its own exit code", async () => {
  const child = fakeChild();
  const p = runCompanion(["task"], () => {}, "r1", { ...opts, spawn: spawnOf(child) }); // prettier-ignore
  child.emit("close", 0);
  assert.equal((await p).code, 0);
  assert.deepEqual(child.killed, []);
});

void test("taskArgs is the read-only blocking task verb with the prompt last", () => {
  assert.deepEqual(taskArgs("/t", "high", "P"), ["task", "--cwd", "/t", "--effort", "high", "--json", "P"]); // prettier-ignore
});
