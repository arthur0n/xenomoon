// Who asked a board question (#156): `askedBy` is the key of the session whose tool call filed the
// question or opened the wait card. Each test drives the real store over a temp project dir.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-asker-")));
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { asked } = await import("./question-test-support.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
const dir = path.join(scratch, ".xenomoon");
const NOW = "2026-12-11T00:00:00.000Z";
const W = "waiting-owner";

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
});

/** The board on disk. @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (
    JSON.parse(readFileSync(path.join(dir, "tasks.json"), "utf8"))
  );
  return /** @type {Task[]} */ (parsed);
};

/** One open flow task for #84 in Build. */
function seed() {
  mkdirSync(dir, { recursive: true });
  const task = { id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: NOW }; // prettier-ignore
  const flow = { issue: "84", at: "build", triage: 0, fix: 0 };
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([{ ...task, flow }]));
}

/** The wait card of #84 after a move into the wait. @param {Parameters<typeof store.applyTaskOp>[2]} [origin]
 * @param {Record<string, unknown>} [extra] */
function waitCardAfterMove(origin, extra = {}) {
  seed();
  const r = store.applyTaskOp({ op: "flow", issue: 84, to: W, why: "The owner must choose.", ...extra }, NOW, origin); // prettier-ignore
  assert.equal(r.error, undefined);
  // The returned list, not the file: JSON drops an undefined-valued field and would hide it.
  const card = store.openWaitCard(r.list, 84);
  assert.ok(card);
  assert.deepEqual(store.openWaitCard(board(), 84)?.askedBy, card.askedBy);
  return card;
}

test("B1: a question filed with a key stores askedBy; without a key the field is absent", () => {
  store.addQuestion(asked({ question: "Which colour?", now: NOW, askedBy: "k1" }));
  const returned = store.addQuestion(asked({ question: "Which size?", now: NOW })).list;
  const [keyed, plain] = board();
  assert.equal(keyed?.askedBy, "k1");
  assert.ok(plain);
  assert.equal("askedBy" in plain, false);
  // JSON drops an undefined-valued field, so the list the store returns is checked too.
  const live = returned.find((t) => t.title === "Which size?");
  assert.ok(live);
  assert.equal("askedBy" in live, false);
});

test("B2: the same open question asked again from another session keeps one task, askedBy = the latest asker", () => {
  store.addQuestion(asked({ question: "Which colour?", now: NOW, askedBy: "k1" }));
  store.addQuestion(asked({ question: "which  COLOUR?", now: NOW, askedBy: "k2" }));
  assert.equal(board().length, 1);
  assert.equal(board()[0]?.askedBy, "k2");
});

test("B2b: asking again with no key leaves the stored asker as it was", () => {
  store.addQuestion(asked({ question: "Which colour?", now: NOW, askedBy: "k1" }));
  store.addQuestion(asked({ question: "Which colour?", now: NOW }));
  assert.equal(board()[0]?.askedBy, "k1");
});

test("B4: a wait card opened by a move with a session origin carries askedBy", () => {
  const card = waitCardAfterMove({ session: "k2" });
  assert.equal(card.askedBy, "k2");
});

test("B4: a wait card opened with no origin has no askedBy field", () => {
  const card = waitCardAfterMove();
  assert.equal("askedBy" in card, false);
});

test("B4: a forged _session in the op input is replaced by the origin's session", () => {
  const card = waitCardAfterMove({ session: "k2" }, { _session: "forged" });
  assert.equal(card.askedBy, "k2");
});

test("B4: a forged _session in the op input is dropped when the origin has no session", () => {
  const card = waitCardAfterMove({ by: "owner" }, { _session: "forged" });
  assert.equal("askedBy" in card, false);
});
