// #112 R11: the store opens the wait card when an issue enters Waiting for the owner, records the
// owner's answer on it (the page's task_update, origin owner) and refuses a move out of the wait without it.
// Each test drives the real store over a temp project dir.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(testTempDir("xeno-wait-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { optionLabel } = await import("../../../lib/question-preset.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const W = "waiting-owner";
const NOW = "2026-12-09T00:00:00.000Z";
const OWNER = /** @type {const} */ ({ by: "owner" });

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
});

/** A board with one open flow task for #84 in `flow` (no v: the design checks of a v2 flow are off).
 * @param {Partial<WaitFlow>} flow */
function seed(flow) {
  mkdirSync(dir, { recursive: true });
  const task = {
    id: "t1",
    title: "#84",
    owner: "agent",
    status: "in_progress",
    kind: "flow",
    created: NOW,
  };
  const state = { issue: "84", at: "build", triage: 0, fix: 0, prFix: 0, ...flow };
  writeFileSync(tasksFile, JSON.stringify([{ ...task, flow: state }], null, 2) + "\n");
}
/** @param {string} to */
const flow = (to) => store.applyTaskOp({ op: "flow", issue: 84, to, why: "The owner must choose." }, NOW); // prettier-ignore
const raw = () => readFileSync(tasksFile, "utf8");
/** @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(raw()));
  return /** @type {Task[]} */ (parsed);
};
/** @returns {WaitFlow} */
const state = () => /** @type {WaitFlow} */ (board().find((t) => t.kind === "flow")?.flow);
const card = () => store.openWaitCard(board(), 84);
/** The owner's answer on card `id` (the page's task_update: origin owner).
 * @param {string} id @param {string} text @param {boolean} [typed] */
const ownerSays = (id, text, typed) =>
  store.applyTaskOp({ op: "update", id, answer: text, ...(typed ? { typed } : {}) }, NOW, OWNER);
/** The labels of the card of a wait from Build (#153: the pick is the move). */
const GO_ON = "Go on at Build";
const BACK = "Back to Design";
/** The owner's click on option `label` of the open card (default: go on at Build). */
function answer(label = GO_ON) {
  const c = card();
  assert.ok(c);
  assert.equal(ownerSays(c.id, label).error, undefined);
}

/** The label and the meaning of each option of a card. @param {Task | undefined} c */
const meanings = (c) => (c?.options ?? []).map((o) => (typeof o === "string" ? [o] : [o.label, o.meaning])); // prettier-ignore

test("store: entering Waiting for the owner opens a question card for the issue in the same write", () => {
  seed({});
  const r = flow(W);
  assert.equal(r.error, undefined);
  const c = card();
  assert.ok(c);
  assert.equal(c.kind, "question");
  assert.equal(c.owner, "user");
  assert.equal(c.status, "pending");
  assert.equal(c.issue, 84);
  assert.equal(c.wait, true);
  assert.equal(c.title, "#84 stopped at Build. Choose where it goes next.");
  assert.deepEqual(meanings(c), [
    [GO_ON, "keeps every approval"],
    [BACK, "cancels the approved Design, its Codex attack and its slices"],
  ]);
  assert.deepEqual(state().wait, { card: c.id });
  assert.match(r.info ?? "", new RegExp(`Card ${c.id} is open for the owner`));
  assert.deepEqual(board(), JSON.parse(JSON.stringify(r.list)));
  // #230: the agent's why is the card's why and is kept on the flow for a lost card.
  assert.equal(c.why, "The owner must choose.");
  assert.equal(state().waitWhy, "The owner must choose.");
});

test("store: a plain wait without why is refused before the move, naming why; nothing is written (#230)", () => {
  seed({});
  const before = raw();
  const r = store.applyTaskOp({ op: "flow", issue: 84, to: W }, NOW);
  assert.match(r.error ?? "", /^op "flow" refused: card refused: it has no "why" \(why the owner is asked now\)/); // prettier-ignore
  assert.match(r.error ?? "", /to:"waiting-owner", why:/);
  assert.equal(raw(), before);
  assert.equal(state().at, "build");
});

test("store: a forced wait (fix budget used) opens its card too", () => {
  seed({ at: "fix", fix: 3, redesigned: true });
  const r = flow("fix");
  assert.match(r.error ?? "", /fix budget is used/);
  assert.equal(state().at, W);
  assert.ok(card(), "the forced wait has its card");
  assert.equal(state().wait?.card, card()?.id);
});

test("store: a move out of the wait without the owner's answer is refused, naming the card; nothing changes", () => {
  seed({});
  flow(W);
  const c = card();
  const before = raw();
  for (const to of ["build", "design"]) {
    const r = flow(to);
    assert.match(r.error ?? "", new RegExp(`^move to "${to}" refused: .* on card ${c?.id}\\.`));
    assert.equal(raw(), before);
  }
  assert.equal(state().at, W);
});

test("store: the owner's click on an option closes the card and makes that move in one write (#153: the pick is the move)", () => {
  seed({});
  flow(W);
  const c = /** @type {Task} */ (card());
  const r = ownerSays(c.id, GO_ON);
  assert.equal(r.error, undefined);
  assert.deepEqual(board(), JSON.parse(JSON.stringify(r.list)));
  const closed = board().find((t) => t.id === c.id);
  assert.equal(closed?.status, "done");
  assert.equal(closed?.answer, GO_ON);
  assert.match(closed?.note ?? "", /^The pick moved #84\. #84 is at Build/);
  assert.equal(store.openWaitCard(board(), 84), undefined);
  assert.equal(state().at, "build");
  assert.equal(state().wait, undefined);
});

test("store: the pick of a dropping option is the owner's confirmed move: Back to Design drops the approval and the attack", () => {
  seed({
    design: /** @type {any} */ ({ lines: {}, slices: [] }),
    attack: /** @type {any} */ ({ findings: [] }),
  });
  flow(W);
  const c = /** @type {Task} */ (card());
  assert.equal(ownerSays(c.id, BACK).error, undefined);
  assert.equal(state().at, "design");
  assert.equal(state().design, undefined);
  assert.equal(state().attack, undefined);
  assert.match(
    board().find((t) => t.id === c.id)?.note ?? "",
    /^The pick moved #84\. #84 is at Design/,
  );
});

test("store: the same answer cannot move the issue twice", () => {
  seed({});
  flow(W);
  const first = /** @type {Task} */ (card());
  answer();
  const once = raw();
  assert.match(ownerSays(first.id, BACK).error ?? "", /is no longer open; nothing changed/);
  assert.equal(raw(), once);
  assert.equal(state().at, "build");
  flow(W);
  const second = /** @type {Task} */ (card());
  assert.notEqual(second.id, first.id);
  const before = raw();
  assert.match(
    ownerSays(first.id, GO_ON).error ?? "",
    new RegExp(`^answer refused: ${first.id} is the wait card of #84 and is no longer open`),
  );
  assert.match(flow("build").error ?? "", new RegExp(`on card ${second.id}\\.`));
  assert.equal(raw(), before);
});

test("store: build → waiting for the owner → design works once; the second card has no Back to Design", () => {
  seed({});
  flow(W);
  answer(BACK);
  assert.equal(state().at, "design");
  assert.equal(state().reworked, true);
  flow("plan");
  flow("build");
  flow(W);
  assert.deepEqual(meanings(card()), [[GO_ON, "keeps every approval"]]);
});

test("store: a wait with no card (an older board) opens one on the refused move and names it", () => {
  seed({ at: W, from: "build" });
  const r = flow("build");
  const c = card();
  assert.ok(c);
  assert.match(r.error ?? "", new RegExp(`none is open\\. .* Card ${c.id} is open now\\.$`));
  assert.equal(state().at, W);
  assert.deepEqual(state().wait, { card: c.id });
});

test("store: an agent answer on the open wait card is refused, board unchanged; the issue stays held", () => {
  seed({});
  flow(W);
  const c = /** @type {Task} */ (card());
  const before = raw();
  for (const origin of [undefined, {}]) {
    const op = { op: "update", id: c.id, answer: "build", _by: "main" };
    const r = store.applyTaskOp(op, NOW, origin);
    assert.match(
      r.error ?? "",
      new RegExp(`^op "update" refused: ${c.id} is the wait card of #84`),
    );
    assert.equal(raw(), before);
  }
  assert.equal(card()?.id, c.id, "the card stays open");
  assert.match(flow("build").error ?? "", new RegExp(`on card ${c.id}\\.`));
  assert.equal(state().at, W);
});

test("store: an agent answer on another question task is still recorded (the wait card guard is narrow)", () => {
  seed({});
  flow(W);
  // #216: an owner to-do ending in "?" is refused; the row is made a question just below.
  const add = store.applyTaskOp({ op: "add", title: "Pick a colour", owner: "user" }, NOW);
  const q = /** @type {Task} */ (add.list.at(-1));
  writeFileSync(
    tasksFile,
    JSON.stringify(
      board().map((t) => (t.id === q.id ? { ...t, kind: "question", issue: 84 } : t)),
      null,
      2,
    ) + "\n",
  );
  const r = store.applyTaskOp({ op: "update", id: q.id, answer: "blue" }, NOW);
  assert.equal(r.error, undefined);
  assert.equal(board().find((t) => t.id === q.id)?.answer, "blue");
});

test("store: Other on the wait card (#288) closes it with `other`, no answer; nothing moves; the wait keeps the words and the session", () => {
  for (const [text, typed] of /** @type {const} */ ([
    ["send it back to design", true],
    ["maybe later", false], // no option label, no flag: Other too
  ])) {
    seed({});
    flow(W);
    const c = /** @type {Task} */ (card());
    const r = store.applyTaskOp({ op: "update", id: c.id, answer: ` ${text} `, ...(typed ? { typed } : {}) }, NOW, { by: "owner", session: "page-1" }); // prettier-ignore
    assert.equal(r.error, undefined);
    const closed = board().find((t) => t.id === c.id);
    assert.equal(closed?.other, text);
    assert.equal(closed?.answer, undefined, "Other never sets answer");
    assert.equal(closed?.status, "done");
    assert.equal(closed?.askedBy, "page-1", "no live holder: the page's session gets the words");
    assert.equal(state().at, W, "nothing moved");
    assert.deepEqual(state().wait, { card: c.id, answered: true, other: { words: text, session: "page-1" } }); // prettier-ignore
  }
});

test("Other's words go to the live session that holds the issue, else the card's live asker, else the page's (#288)", async () => {
  const { ownerWaitAnswer } = await import("./tasks-store.wait.js");
  seed({});
  flow(W);
  const c = /** @type {Task} */ (card());
  const held = board().map((t) => (t.kind === "flow" && t.flow ? { ...t, flow: { ...t.flow, session: "holder" } } : t.id === c.id ? { ...t, askedBy: "asker" } : t)); // prettier-ignore
  /** @param {string[]} live */
  const sentTo = (live) => {
    const op = { op: "update", id: c.id, answer: "hold it", typed: true };
    const r = ownerWaitAnswer(held, op, { by: "owner", session: "page" }, () => ({}), NOW, (k) => live.includes(k)); // prettier-ignore
    const f = /** @type {WaitFlow | undefined} */ (r?.list.find((t) => t.kind === "flow")?.flow);
    return [f?.wait?.other?.session, r?.list.find((t) => t.id === c.id)?.askedBy];
  };
  assert.deepEqual(sentTo(["holder", "asker"]), ["holder", "holder"]);
  assert.deepEqual(sentTo(["asker"]), ["asker", "asker"]);
  assert.deepEqual(sentTo([]), ["page", "page"]);
});

test("store: a wait closed by Other is not repaired on the next board read; the agent may then move it (#288)", () => {
  seed({});
  flow(W);
  const c = /** @type {Task} */ (card());
  assert.equal(ownerSays(c.id, "hold it", true).error, undefined);
  store.applyTaskOp({ op: "add", title: "a later board read", owner: "agent" }, NOW);
  const waits = board().filter((t) => t.wait === true);
  assert.deepEqual(waits.map((t) => [t.id, t.status]), [[c.id, "done"]], "no new card"); // prettier-ignore
  assert.equal(store.openWaitCard(board(), 84), undefined);
  assert.equal(flow("build").error, undefined, "the agent acts on the words");
  assert.equal(state().at, "build");
});

test("store: the answer turn of a wait closed by Other gives his words and the possible moves (#288)", async () => {
  const { answerTurn } = await import("../../core/session-client-messages.js");
  seed({});
  flow(W);
  const c = /** @type {Task} */ (card());
  const r = ownerSays(c.id, "split it in two first", true);
  assert.match(r.info ?? "", /nothing was moved, approved or saved/);
  const block = answerTurn(/** @type {Task} */ (board().find((t) => t.id === c.id))).message.content[0]; // prettier-ignore
  const text = typeof block === "object" && "text" in block ? block.text : "";
  assert.match(text, /with Other/);
  assert.match(text, /Owner's answer \(Other, his own words\): "split it in two first"/);
  assert.match(text, /Other approves nothing/);
  assert.match(text, /\{op:"flow", issue:"84", to:"build"\} \(Go on at Build\)/);
  assert.match(text, /\{op:"flow", issue:"84", to:"design"\} \(Back to Design\)/);
  assert.doesNotMatch(text, /Answer: |not recorded/);
});

test("store: Other on a consent card approves nothing: package, accept, adopt and a review's Merge as it is (#288)", () => {
  const review = { head: "abcdef0123456789", counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, text: "## [P1] x" }; // prettier-ignore
  /** @type {[string, Partial<WaitFlow>][]} */
  const waits = [
    ["package", { at: W, from: "build", packageAsk: { command: "npm i -E left-pad@1.0.0", cwd: "/p", why: "not named", external: "none" } }], // prettier-ignore
    ["accept", { at: W, from: "fix", acceptKnown: true, waitWhy: "two P2 left" }],
    ["adopt", { at: W, from: "build", adoptAsk: { target: "main", prs: [{ number: 5, title: "x", headRefName: "b" }], stops: ["merged"] } }], // prettier-ignore
    ["review", { at: W, from: "publish", review }],
  ];
  for (const [kind, wait] of waits) {
    seed(/** @type {Partial<WaitFlow>} */ (wait));
    store.applyTaskOp({ op: "add", title: "read the board", owner: "agent" }, NOW); // repairs: the card opens
    const c = /** @type {Task} */ (card());
    assert.ok(c, kind);
    const yes = optionLabel((c.options ?? [])[0] ?? "");
    const before = state();
    const r = ownerSays(c.id, yes, true); // the yes label typed is Other, never the yes
    assert.equal(r.error, undefined, kind);
    assert.equal(r.accept, undefined, `${kind}: nothing to merge`);
    const after = state();
    assert.equal(after.at, W, `${kind}: nothing moved`);
    assert.deepEqual({ ...after, wait: undefined }, { ...before, wait: undefined }, `${kind}: nothing saved`); // prettier-ignore
    assert.equal(after.packageYes, undefined);
    assert.equal(board().find((t) => t.id === c.id)?.answer, undefined, kind);
  }
});

test("store: an agent answer on a closed wait card is refused too; the card keeps the owner's answer", () => {
  seed({});
  flow(W);
  const c = /** @type {Task} */ (card());
  answer();
  const before = raw();
  const r = store.applyTaskOp({ op: "update", id: c.id, answer: BACK, _by: "main" }, NOW);
  assert.match(r.error ?? "", new RegExp(`^op "update" refused: ${c.id} is the wait card of #84`));
  assert.equal(raw(), before);
  assert.equal(state().at, "build");
});

/** Every way to close card `id` without an answer: a status change to done and op "remove". */
const closers = (/** @type {string} */ id) => [
  { op: "update", id, status: "done" },
  { op: "remove", id },
];

test("store: the owner cannot close or remove the open wait card from the board; board unchanged (R11d)", () => {
  seed({});
  flow(W);
  const c = /** @type {Task} */ (card());
  const before = raw();
  for (const op of closers(c.id)) {
    const r = store.applyTaskOp(op, NOW, OWNER);
    assert.match(r.error ?? "", new RegExp(`^op "${op.op}" refused: ${c.id} is the open wait card of #84;.*Answer the card by picking an option`)); // prettier-ignore
    assert.equal(raw(), before);
  }
  assert.equal(card()?.id, c.id);
  assert.equal(state().wait?.answered, undefined);
});

test("store: an agent cannot close or remove the open wait card either; board unchanged (R11d)", () => {
  seed({});
  flow(W);
  const c = /** @type {Task} */ (card());
  const before = raw();
  for (const op of closers(c.id)) {
    const r = store.applyTaskOp({ ...op, _by: "main" }, NOW);
    assert.match(r.error ?? "", /Answer the card by picking an option/);
    assert.equal(raw(), before);
  }
  assert.equal(state().at, W);
});

test("store: a closed wait card (the issue left the wait) is removed like any closed task (R11d)", () => {
  seed({});
  flow(W);
  const c = /** @type {Task} */ (card());
  answer();
  assert.equal(state().at, "build");
  const r = store.applyTaskOp({ op: "remove", id: c.id }, NOW, OWNER);
  assert.equal(r.error, undefined);
  assert.equal(
    board().some((t) => t.id === c.id),
    false,
  );
});

// #162 (F9): the owner-granted round enters Fix through the wait card, not the publish tool.
const REVIEW = { head: "ab12".repeat(10), counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, text: "## [P1] A hole" }; // prettier-ignore
const SENT = { head: REVIEW.head, findings: REVIEW.text };

test("store: One more fix round on a Publish review saves sentToFix (head and findings) as it drops the review", () => {
  seed({ at: "publish", prFix: 3, review: REVIEW });
  assert.match(flow("fix").error ?? "", /fix budget is used/);
  answer("One more fix round");
  const s = state();
  assert.deepEqual({ at: s.at, prFix: s.prFix, review: s.review }, { at: "fix", prFix: 4, review: undefined }); // prettier-ignore
  assert.deepEqual(s.sentToFix, SENT);
});

test("store: a return to Design drops sentToFix", () => {
  seed({ at: "fix", fix: 1, sentToFix: SENT });
  const r = store.applyTaskOp({ op: "flow", issue: 84, to: "design", confirmed: true }, NOW);
  assert.equal(r.error, undefined);
  assert.equal(state().at, "design");
  assert.equal(state().sentToFix, undefined);
});
