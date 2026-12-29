// #140: the objective's guidance lines (objectiveLines) follow github.noAgentPush, read from
// the project's settings file at each call; with the flag off they are the lines of today.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";

const scratch = realpathSync(testTempDir("xeno-objective-"));
process.env.GAME_DIR = scratch;
const { objectiveLines, issueStop } = await import("./flow-objective.js");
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

// #151: each issue's line follows its How far stop (the owner's answered "how-far" question).
test("issue at Review whose owner answered no commit: the line moves Commit into Ready, not committed; no answer: into Commit", () => {
  settings({ ...gh(false), issuesRepo: "octo-co/app" });
  const placed = board(["review"]);
  const question = /** @type {Task} */ (
    /** @type {unknown} */ ({ id: "q1", kind: "question", status: "done", owner: "user", title: "How far?", created: NOW, preset: "how-far", repo: "octo-co/app", issue: 84, answer: "no commit" }) // prettier-ignore
  );
  const [held] = objectiveLines([...placed, question]) ?? [];
  assert.match(String(held), /commit → Ready, not committed/);
  // Pair: the same board without the answer.
  const [free] = objectiveLines(placed) ?? [];
  assert.match(String(free), /commit → Commit/);
});

// #244: a bare tag entry (85) resolved to its repo-keyed flow (x#85) reads that flow's saved stop.
test("a bare tag entry reads the How far stop saved on its repo-keyed flow", () => {
  settings(gh(false));
  const aim = { id: "obj", kind: "objective", status: "pending", owner: "agent", title: "ship", tag: { shape: "serial", limit: 1, issues: [{ issue: 85 }] } }; // prettier-ignore
  const run = { id: "f85", kind: "flow", status: "in_progress", owner: "agent", title: "x#85 · review", created: NOW, flow: { issue: "x#85", at: "review", triage: 0, fix: 0, howFar: "no-commit" } }; // prettier-ignore
  const [line] = objectiveLines(/** @type {Task[]} */ (/** @type {unknown} */ ([aim, run]))) ?? [];
  assert.match(String(line), /commit → Ready, not committed/);
});

// issueStop (#151): the stop of one issue from the board and the project's binding.
/** A how-far question: `answer` null → unanswered. @param {number} i @param {number} issue @param {string | null} answer */
const howFar = (i, issue, answer) =>
  /** @type {Task} */ (
    /** @type {unknown} */ ({ id: `q${i}`, kind: "question", status: answer == null ? "pending" : "done", owner: "user", title: "How far?", created: `2026-12-09T00:00:0${i}.000Z`, preset: "how-far", repo: "octo-co/app", issue, ...(answer == null ? {} : { answer }) }) // prettier-ignore
  );

test("issueStop: an issue that is not a number gives null; a number with an answer gives its stop", () => {
  settings({ ...gh(false), issuesRepo: "octo-co/app" });
  const list = [howFar(1, 84, "no commit")];
  assert.equal(issueStop(list, "abc"), null);
  assert.equal(issueStop(list, undefined), null);
  // Pair: the same list for issue 84.
  assert.equal(issueStop(list, "84"), "no-commit");
});

test("issueStop: a github block the binding cannot read gives null, not a throw", () => {
  const list = [howFar(1, 84, "no commit")];
  settings({ ...gh(false), issuesRepo: "octo-co/app" });
  assert.equal(issueStop(list, 84), "no-commit");
  settings({ ...gh(false), noAgentPush: "yes", issuesRepo: "octo-co/app" }); // a github block that fails its checks
  assert.equal(issueStop(list, 84), null);
});

test("issueStop: an unanswered how-far question newer than an answered one does not hide the answer", () => {
  settings({ ...gh(false), issuesRepo: "octo-co/app" });
  assert.equal(issueStop([howFar(1, 84, "no commit"), howFar(2, 84, null)], 84), "no-commit");
  // Pair: a newer answered question wins.
  assert.equal(issueStop([howFar(1, 84, "no commit"), howFar(2, 84, "push")], 84), "push");
});
