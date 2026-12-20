// #216: an owner task is an ASYNC TODO, a real to-do only. A new one whose title ends in "?" is
// refused (a question goes through the ask tool); a normal to-do is filed. GAME_DIR is one temp
// project set before the dynamic import; each test clears its .xenomoon.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-todo-")));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");

const NOW = "2026-12-19T00:00:00.000Z";

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

test("an owner to-do whose title ends in '?' is refused and points at the ask tool", () => {
  const one = store.applyTaskOp({ op: "add", owner: "user", title: "Which logo do we use? " }, NOW);
  assert.match(one.error ?? "", /refused.*question goes through the ask tool/);
  const batch = { op: "add", tasks: [{ title: "fine" }, { owner: "user", title: "Ok?" }] };
  assert.match(store.applyTaskOp(batch, NOW).error ?? "", /ask tool/);
  assert.deepEqual(store.readTasks(), []);
});

test("a long owner to-do ending in '?' with an issue is refused before the '#N: ' prefix and cut (#211)", () => {
  const title = `${"a".repeat(194)}?`;
  const res = store.applyTaskOp({ op: "add", owner: "user", title, issue: 207 }, NOW);
  assert.match(res.error ?? "", /ask tool/);
  assert.deepEqual(store.readTasks(), []);
});

test("a normal owner to-do and an agent task ending in '?' are filed", () => {
  const res = store.applyTaskOp({ op: "add", owner: "user", title: "Upload the logo" }, NOW);
  assert.equal(res.error, undefined);
  assert.equal(store.applyTaskOp({ op: "add", title: "Check why?" }, NOW).error, undefined);
  assert.deepEqual(
    store.readTasks().map((t) => [t.owner, t.title]),
    [
      ["user", "Upload the logo"],
      ["agent", "Check why?"],
    ],
  );
});
