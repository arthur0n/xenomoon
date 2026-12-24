// #151: the store passes each issue's How far stop (the owner's answered "how-far" board
// question, issueStop in flow-objective.js) to the flow rules at every op "flow" and op "next".
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined)); // puts back this run's marker (#140)

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-stop-")));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");

const dir = path.join(scratch, ".xenomoon");
const settingsFile = path.join(dir, "settings.json");
const REPO = "octo-co/app";

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const github = { user: "octo-cat", commitEmail: "dev@example.invalid", issuesRepo: REPO };
  writeFileSync(settingsFile, JSON.stringify({ github }));
  startedOn(settingsFile); // the server as started on it (#140)
});

/** A fake gh: each issue reads OPEN (a first placement reads its state, #232); no network. */
const OPEN = { gh: () => JSON.stringify({ state: "OPEN" }) };

/** The board holds one answered How far question per [issue, answer, repo]. @param {Array<[number, string, string?]>} qs */
function answered(qs) {
  const list = qs.map(([issue, answer, repo = REPO], i) => ({
    id: `q${i + 1}`, kind: "question", status: "done", owner: "user", title: "How far?",
    created: `2026-12-09T00:00:0${i}.000Z`, preset: "how-far", repo, issue, answer,
  })); // prettier-ignore
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify(list));
}
/** Place the issue at Review, then move it to Commit: where it lands, and the line of op "next".
 * @param {string} issue */
function reviewToCommit(issue) {
  const op = (/** @type {Record<string, unknown>} */ o) =>
    store.applyTaskOp(/** @type {any} */ (o), "2026-12-09T01:00:00.000Z", {}, OPEN);
  const placed = op({ op: "flow", issue, to: "review" });
  assert.equal(placed.error, undefined);
  const next = op({ op: "next", issue }).info ?? "";
  const moved = op({ op: "flow", issue, to: "commit" });
  const at = moved.list.find((t) => t.kind === "flow" && t.flow?.issue === issue)?.flow?.at;
  return { at, next };
}

test("an issue whose owner answered no commit: Review → Commit lands in Ready, not committed; the paired issue with no answer goes to Commit", () => {
  answered([[151, "no commit"]]);
  const held = reviewToCommit("151");
  assert.equal(held.at, "ready-not-committed");
  assert.match(held.next, /commit → Ready, not committed/);
  // Pair: no answer for #152 → the move of today.
  const free = reviewToCommit("152");
  assert.equal(free.at, "commit");
  assert.match(free.next, /commit → Commit/);
});

test("only the newest answer of the project's issues repo counts; an answer that is no label holds nothing", () => {
  // #153: newest answer is push (no hold at Commit); #154: answered for another repo; #155: no label.
  answered([[153, "no commit"], [153, "push"], [154, "no commit", "octo-co/other"], [155, "nope"]]); // prettier-ignore
  assert.equal(reviewToCommit("153").at, "commit");
  assert.equal(reviewToCommit("154").at, "commit");
  assert.equal(reviewToCommit("155").at, "commit");
  // Pair: the same no-commit answer in this repo holds.
  answered([[154, "no commit"]]);
  assert.equal(reviewToCommit("154").at, "ready-not-committed");
});

/** Review → Commit → Publish for one issue: where the Publish move lands, and the line of op "next" at Commit.
 * @param {string} issue */
function commitToPublish(issue) {
  const op = (/** @type {Record<string, unknown>} */ o) =>
    store.applyTaskOp(/** @type {any} */ (o), "2026-12-09T01:00:00.000Z", {}, OPEN);
  for (const to of ["review", "commit"])
    assert.equal(op({ op: "flow", issue, to }).error, undefined);
  const next = op({ op: "next", issue }).info ?? "";
  const moved = op({ op: "flow", issue, to: "publish" });
  assert.equal(moved.error, undefined);
  const at = moved.list.find((t) => t.kind === "flow" && t.flow?.issue === issue)?.flow?.at;
  return { at, next };
}

test("an issue whose owner answered commit: Commit → Publish lands in Ready, not published; the paired issue answered push goes to Publish", () => {
  answered([[161, "commit"], [162, "push"]]); // prettier-ignore
  const held = commitToPublish("161");
  assert.equal(held.at, "ready-not-published");
  assert.match(held.next, /publish → Ready, not published/);
  // Pair: push holds nothing at Publish.
  const free = commitToPublish("162");
  assert.equal(free.at, "publish");
  assert.match(free.next, /publish → Publish/);
});
