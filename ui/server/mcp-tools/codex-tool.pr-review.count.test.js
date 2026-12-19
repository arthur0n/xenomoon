// #217 slice 2 (F5): a direct pr-review (the codex tool's own path) keeps its review on the flow
// task BEFORE its move to Fix, so the move spends the PR review count, and at PR 3 the issue waits
// for the owner on today's review card (Merge as it is, One more fix round) with the findings.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-pr-count-")));
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { defaultFlow, prReviewMove } = await import("./codex-tool.pr-review.js");

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("../../lib/types.js").FlowState} FlowState */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const HEAD = "e".repeat(40);
const TEXT = "## [P1] A hole\n- where: app.js:3\n- what: it breaks.\n";
/** A posted fix verdict of the run. @type {import("./codex-tool.pr-review.js").PrOutcome} */
const OUT = { posted: true, verdict: "fix", counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, head: HEAD, pr: 42, issue: "217", text: "Receipt posted." }; // prettier-ignore
const flow = defaultFlow(() => undefined);

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
});

/** #217 on the board. @param {Partial<FlowState>} over */
function seed(over) {
  mkdirSync(dir, { recursive: true });
  const f = { issue: "217", at: "publish", triage: 0, fix: 0, prFix: 0, ...over };
  const task = { id: "t1", title: "#217", owner: "agent", status: "in_progress", kind: "flow", created: "2026-12-19T00:00:00.000Z", flow: f }; // prettier-ignore
  writeFileSync(tasksFile, JSON.stringify([task], null, 2) + "\n");
}
/** @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(readFileSync(tasksFile, "utf8")));
  return /** @type {Task[]} */ (parsed);
};
/** @returns {FlowState} */
const state = () => /** @type {FlowState} */ (board().find((t) => t.kind === "flow")?.flow);

test("a direct pr-review at Publish spends one round of the PR review count, not the code count", async () => {
  seed({ fix: 3, prFix: 1 });
  const text = await prReviewMove(OUT, flow, TEXT);
  const s = state();
  assert.deepEqual([s.at, s.fix, s.prFix, s.fixBy], ["fix", 3, 2, "pr"], text);
  assert.equal(s.review, undefined, "the new entry into Fix drops the kept review");
  assert.deepEqual(s.sentToFix?.head, HEAD, "the move saved the reviewed head for the re-check");
});

test("a direct pr-review at PR 3 waits for the owner on today's review card with the findings", async () => {
  seed({ prFix: 3 });
  const text = await prReviewMove(OUT, flow, TEXT);
  const s = state();
  assert.deepEqual([s.at, s.from, s.prFix], ["waiting-owner", "publish", 3], text);
  assert.equal(s.review?.text, TEXT);
  const card = store.openWaitCard(board(), 217);
  const labels = (card?.options ?? []).map((o) => (typeof o === "string" ? o : o.label));
  assert.deepEqual(labels, ["Merge as it is", "One more fix round"]);
  assert.match(card?.findings ?? "", /## \[P1\] A hole/);
});

test("a direct pr-review keeps no review when the issue is not at Publish", async () => {
  seed({ at: "build" });
  const text = await prReviewMove(OUT, flow, TEXT);
  const s = state();
  assert.equal(s.review, undefined, "a refused move leaves no stale review behind");
  assert.deepEqual([s.at, s.fix, s.prFix], ["build", 0, 0], text);
});

test("a direct pr-review's fix verdict at Commit moves nothing: no free Commit → Fix loop", async () => {
  seed({ at: "commit" });
  const before = readFileSync(tasksFile, "utf8");
  const text = await prReviewMove(OUT, flow, TEXT);
  assert.equal(readFileSync(tasksFile, "utf8"), before, "no move, no kept review");
  assert.equal(text, "Receipt posted. #217 is at commit, not at Publish, so it was not moved.");
});
