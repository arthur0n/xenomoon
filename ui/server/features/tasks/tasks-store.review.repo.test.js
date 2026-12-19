// #198: the kept review and the owner's card carry the review's repo; a card made for one repo's
// review never accepts another repo's review at the same head with the same counts.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-review-repo-")));
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { reviewIsOf, writeAcceptance, writeReview } = await import("./tasks-store.review.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const NOW = "2026-12-17T00:00:00.000Z";
const HEAD = "ab12".repeat(10);
const counts = { p0: 0, p1: 1, p2: 0, p3: 0 };
const A = { head: HEAD, counts, text: "## [P1] A hole", repo: "alpha-app" };
const B = { ...A, repo: "alpha-site" };

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "164", at: "publish", triage: 0, fix: 0, prFix: 3 };
  const task = { id: "t1", title: "#164", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(tasksFile, JSON.stringify([task], null, 2) + "\n");
});
/** @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(readFileSync(tasksFile, "utf8")));
  return /** @type {Task[]} */ (parsed);
};
const card = () => store.openWaitCard(board(), 164);
const forced = () => store.applyTaskOp({ op: "flow", issue: 164, to: "fix" }, NOW);

test("reviewIsOf: same head AND same repo; no repo on both is the same", () => {
  assert.equal(reviewIsOf(B, "alpha-site", HEAD), true);
  assert.equal(reviewIsOf(B, "alpha-app", HEAD), false);
  assert.equal(reviewIsOf(B, undefined, HEAD), false);
  assert.equal(reviewIsOf({ head: HEAD, counts, text: "" }, undefined, HEAD), true);
  assert.equal(reviewIsOf(B, "alpha-site", "ef".repeat(20)), false);
});

test("writeReview keeps the repo; the card carries it and its text names it", () => {
  writeReview(164, B);
  forced();
  const c = card();
  assert.deepEqual(c?.reviewed, { head: HEAD, counts, repo: "alpha-site" });
  assert.equal(c?.findings, `P0 0 · P1 1 · P2 0 · P3 0 on commit ${HEAD.slice(0, 12)} in alpha-site\n\n${A.text}`); // prettier-ignore
});

test("a card made for B's review does not accept A's kept review (same head, same counts)", () => {
  writeReview(164, B);
  forced();
  const id = card()?.id ?? "";
  writeReview(164, A);
  const r = store.applyTaskOp({ op: "update", id, answer: "Merge as it is" }, NOW, { by: "owner" });
  assert.deepEqual(r.accept, { issue: "164", card: id, head: HEAD, counts, repo: "alpha-site", why: "the review changed since this card was made" }); // prettier-ignore
  const before = readFileSync(tasksFile, "utf8");
  const refused = writeAcceptance({ issue: "164", card: id, head: HEAD, counts, repo: "alpha-site" }); // prettier-ignore
  assert.match(refused.error ?? "", /^Merge as it is was not recorded/);
  assert.equal(readFileSync(tasksFile, "utf8"), before, "nothing accepted");
});

test("a card made for B's review accepts B's pick", () => {
  writeReview(164, B);
  forced();
  const id = card()?.id ?? "";
  const r = store.applyTaskOp({ op: "update", id, answer: "Merge as it is" }, NOW, { by: "owner" });
  assert.deepEqual(r.accept, { issue: "164", card: id, head: HEAD, counts, repo: "alpha-site" });
  assert.equal(writeAcceptance({ issue: "164", card: id, head: HEAD, counts, repo: "alpha-site" }).error, undefined); // prettier-ignore
});
