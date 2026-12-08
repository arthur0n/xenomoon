// #140: the objective's guidance lines (objectiveLines) follow github.noAgentPush, read from
// the project's settings file at each call; with the flag off they are the lines of today.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-objective-")));
process.env.GAME_DIR = scratch;
const { objectiveLines } = await import("./flow-objective.js");
const { flowLine, setFlow } = await import("./flow-task.js");

/** @typedef {import("../../../lib/types.js").Task} Task */

const dir = path.join(scratch, ".xenomoon");
const NOW = "2026-12-07T00:00:00.000Z";
const OWNER_SENTENCE = /Publishing is the owner's in this project/;
/** The move into the Publish step (flag on, "publish" lands in Ready, not published instead). */
const PUBLISH_MOVE = /→ Publish[,;.]/;

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The settings file: `github` undefined → no block, a string → that raw text. @param {unknown} [github] */
function settings(github) {
  mkdirSync(dir, { recursive: true });
  const body =
    typeof github === "string" ? github : JSON.stringify(github === undefined ? {} : { github });
  writeFileSync(path.join(dir, "settings.json"), body);
}
/** @param {boolean} noAgentPush */
const gh = (noAgentPush) => ({ user: "octo-cat", commitEmail: "dev@example.invalid", noAgentPush });

/** A serial objective on issue 84 and its flow task walked to `moves`. @param {string[]} moves */
function board(moves) {
  let list = /** @type {Task[]} */ ([
    /** @type {Task} */ (
      /** @type {unknown} */ ({
        id: "obj",
        kind: "objective",
        status: "pending",
        owner: "agent",
        title: "ship 84",
        tag: { shape: "serial", limit: 1, issues: [{ issue: 84 }] },
      })
    ),
  ]);
  for (const to of moves) {
    const res = setFlow(list, { issue: 84, to }, NOW, { noAgentPush: true });
    assert.equal(res.list === list, false, res.error);
    list = res.list;
  }
  return list;
}
/** The flow state of issue 84. @param {Task[]} list */
const state = (list) =>
  /** @type {import("../../../lib/types.js").FlowState} */ (list.find((t) => t.flow)?.flow);

// Ready, not published is an owner stop: its objective line is "needs your answer", not a flowLine.
test("flag on, issue at Commit: no Publish move, the owner sentence", () => {
  settings(gh(true));
  const [line] = objectiveLines(board(["commit"])) ?? [];
  assert.match(String(line), OWNER_SENTENCE);
  assert.doesNotMatch(String(line), PUBLISH_MOVE);
});

test("flag off or no github block, issue at Commit: the line of today (flowLine without rules)", () => {
  const list = board(["commit"]);
  const today = flowLine(state(list), false, false);
  assert.match(today, PUBLISH_MOVE);
  settings(gh(false));
  assert.deepEqual(objectiveLines(list), [today]);
  settings(undefined);
  assert.deepEqual(objectiveLines(list), [today]);
});

test("a broken github block reads as the flag on: the line never sends the agent to Publish", () => {
  settings({ ...gh(true), noAgentPush: "yes" });
  const [line] = objectiveLines(board(["commit"])) ?? [];
  assert.match(String(line), OWNER_SENTENCE);
});
