// Answer routing (#156): the owner's answer on a board question goes to the live session that
// asked it (`askedBy` = its key), not to the session whose page the owner clicked in. Each case
// reads what the inboxes and pages really received.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
const scratch = realpathSync(testTempDir("xeno-answer-"));
process.env.GAME_DIR = scratch;
const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const { handleClientMessage, setReopenChat } = await import("./session-client-messages.js");
const { chatKnown } = await import("./chat-known.js");
const { trackSession, untrackSession, registerLive, dropLive } = await import("./registry.js");
const { features } = await import("./feature-port.js");

/** @typedef {import("./connection.js").LiveSession} LiveSession */
/** @typedef {import("./session.js").SessionState} SessionState */

/** @type {LiveSession[]} */
let tracked = [];

beforeEach(() => {
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
});
afterEach(() => {
  for (const ls of tracked) {
    untrackSession(ls);
    dropLive(/** @type {string} */ (ls.id));
  }
  tracked = [];
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  mock.restoreAll();
});

/** Put one open question on the board. @param {string | undefined} askedBy */
function seed(askedBy) {
  const q = { id: "q1", title: "Which colour?", owner: "user", status: "pending", kind: "question", created: "2026-12-11T00:00:00.000Z", ...(askedBy ? { askedBy } : {}) }; // prettier-ignore
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify([q]));
}

/** A page's session: its send and inbox doubles; tracked when it is a live session. `key` is its
 * SDK id here too: `askedBy` names a session by its id (#327).
 * @param {string} key @param {{ live?: boolean }} [opts] */
function makePage(key, { live = true } = {}) {
  const send = mock.fn(/** @type {(m: import("../../lib/types.js").OutMsg) => void} */ (() => {}));
  const inbox = { push: mock.fn() };
  const ls = /** @type {LiveSession} */ (/** @type {unknown} */ ({ key, id: key, send, inbox }));
  if (live) {
    trackSession(ls);
    registerLive(key, ls);
    tracked.push(ls);
  }
  /** @type {import("./session-client-messages.js").PendingHolder} */
  const holder = { pending: new Map(), activitySeq: 0, id: key };
  const deps = {
    log: mock.fn(),
    send,
    inbox,
    holder,
    key,
    session: /** @type {SessionState} */ (/** @type {unknown} */ ({})),
  };
  /** The status banners this page was sent. */
  const banners = () =>
    send.mock.calls
      .map((c) => c.arguments[0])
      .filter((m) => m.type === "status" && /answer to q1 received/.test(String(m.text)));
  return { deps, send, inbox, banners };
}

/** The owner answers q1 on the page of `page`. @param {ReturnType<typeof makePage>} page */
function answerOn(page) {
  const msg = { type: "task_update", op: "update", id: "q1", answer: "blue" };
  handleClientMessage(Buffer.from(JSON.stringify(msg)), page.deps);
}

test("C1: the answer goes to the live asker's inbox; the answering session's inbox gets none; both pages get the banner", () => {
  const asker = makePage("k-asker");
  const answering = makePage("k-answering");
  seed("k-asker");
  answerOn(answering);
  assert.equal(asker.inbox.push.mock.callCount(), 1);
  assert.deepEqual(answering.inbox.push.mock.calls, []);
  assert.equal(answering.banners().length, 1);
  assert.equal(asker.banners().length, 1);
});

for (const [what, askedBy, live] of /** @type {const} */ ([
  ["C2: askedBy is the key of no live session", "k-gone", true],
  ["C2: askedBy is the key of a session that ended (no longer tracked)", "k-ended", false],
])) {
  test(`${what}: the answering session gets the turn and the banner`, () => {
    makePage("k-ended", { live });
    const answering = makePage("k-answering");
    seed(askedBy);
    answerOn(answering);
    assert.equal(answering.inbox.push.mock.callCount(), 1);
    assert.equal(answering.banners().length, 1);
  });
}

test("C3: a question with no askedBy goes to the answering session, as before", () => {
  const other = makePage("k-other");
  const answering = makePage("k-answering");
  seed(undefined);
  answerOn(answering);
  assert.equal(answering.inbox.push.mock.callCount(), 1);
  assert.equal(answering.banners().length, 1);
  assert.deepEqual(other.inbox.push.mock.calls, []);
  assert.deepEqual(other.send.mock.calls, []);
});

test("C4: the asker is the answering session: one turn and one banner, no duplicate", () => {
  const same = makePage("k-same");
  seed("k-same");
  answerOn(same);
  assert.equal(same.inbox.push.mock.callCount(), 1);
  assert.equal(same.banners().length, 1);
});

test("C6 (#327): B's page answers closed A's card: A starts again in the background and gets it, B gets no turn", (t) => {
  const b = makePage("B");
  const a = makePage("A", { live: false });
  /** @type {string[]} */
  const started = [];
  setReopenChat((id) => {
    started.push(id);
    const ls = /** @type {LiveSession} */ (/** @type {unknown} */ ({ key: "k-new", id, send: a.send, inbox: a.inbox })); // prettier-ignore
    registerLive(id, ls);
    tracked.push(ls);
    return ls;
  });
  t.after(() => {
    setReopenChat(() => undefined);
  });
  seed("A");
  answerOn(b);
  assert.deepEqual(started, ["A"]);
  assert.equal(a.inbox.push.mock.callCount(), 1);
  assert.deepEqual(b.inbox.push.mock.calls, []);
  assert.equal(b.banners().length, 1, "B's page only says so");
});

test("C6 (#327): paused: an answer for a closed chat starts nothing, is not recorded, and the answering page is told at once", (t) => {
  const b = makePage("B");
  makePage("A", { live: false });
  /** @type {string[]} */
  const started = [];
  setReopenChat(
    (id) => void started.push(id),
    () => true,
  );
  t.after(() => {
    setReopenChat(() => undefined);
  });
  writeFileSync(path.join(scratch, ".xenomoon", "pause.json"), JSON.stringify({ since: "2026-12-30T00:00:00.000Z", by: "owner", sessions: [] })); // prettier-ignore
  seed("A");
  answerOn(b);
  assert.deepEqual(started, []);
  assert.deepEqual(b.inbox.push.mock.calls, []);
  const card = features()
    .tasks.readTasks()
    .find((x) => x.id === "q1");
  assert.equal(card?.status, "pending");
  assert.equal(card?.answer, undefined);
  const told = b.send.mock.calls.map((c) => c.arguments[0]);
  assert.ok(told.some((m) => m.type === "task_refused"));
  assert.ok(
    told.some((m) => m.type === "status" && /^The project is paused\./.test(String(m.text))),
  );
});

test("C6 (#327): a deleted or unknown chat that asked: the answering session gets the turn", (t) => {
  const b = makePage("B");
  setReopenChat(() => undefined);
  t.after(() => {
    setReopenChat(() => undefined);
  });
  seed("gone");
  answerOn(b);
  assert.equal(b.inbox.push.mock.callCount(), 1);
});

test("chatKnown: a chat with its transcript on disk; none for a deleted one, a key-form or a path name", () => {
  const dir = path.join(scratch, "transcripts");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "chat-a.jsonl"), "");
  assert.equal(chatKnown("chat-a", dir), true);
  assert.equal(chatKnown("chat-b", dir), false);
  assert.equal(chatKnown("../transcripts/chat-a", dir), false, "a name with a path part");
  assert.equal(chatKnown(undefined, dir), false);
});

/** A Publish review wait card of #84 (the card no longer shows the kept review, so "Merge as it is"
 * is answered without gh), asked by `askedBy`. @param {string | undefined} askedBy @returns {string} the card id */
function seedReviewCard(askedBy) {
  features().tasks.applyTaskOp({ op: "flow", issue: 84, _by: "main" }, "now");
  const file = path.join(scratch, ".xenomoon", "tasks.json");
  const [flowTask] = features().tasks.readTasks();
  const flow = { ...flowTask?.flow, at: "publish", fix: 0, prFix: 3, review: { head: "ab".repeat(20), counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, text: "## [P1] x" } }; // prettier-ignore
  writeFileSync(file, JSON.stringify([{ ...flowTask, flow }]));
  features().tasks.applyTaskOp({ op: "flow", issue: 84, to: "fix", _by: "main" }, "now");
  const card = features()
    .tasks.readTasks()
    .find((t) => t.kind === "question" && t.wait === true && t.status !== "done");
  assert.ok(card, "the review card is open");
  const { reviewed: _shown, ...rest } = card;
  const list = features().tasks.readTasks().map((t) => (t.id === card.id ? { ...rest, ...(askedBy ? { askedBy } : {}) } : t)); // prettier-ignore
  writeFileSync(file, JSON.stringify(list));
  return card.id;
}

/** The owner picks "Merge as it is" on `card` from `page`. @param {ReturnType<typeof makePage>} page @param {string} card */
function mergeOn(page, card) {
  const msg = { type: "task_update", op: "update", id: card, answer: "Merge as it is" };
  handleClientMessage(Buffer.from(JSON.stringify(msg)), page.deps);
}

/** The message types the page's `send` got. @param {ReturnType<typeof makePage>} page */
const sentTypes = (page) => page.send.mock.calls.map((c) => c.arguments[0].type);

test("C5: Merge as it is picked on B's page: the continuation turn lands in the live asker A's inbox, B's inbox gets none, the feedback stays on B's page", () => {
  const a = makePage("k-asker");
  const b = makePage("k-answering");
  const card = seedReviewCard("k-asker");
  mergeOn(b, card);
  assert.equal(a.inbox.push.mock.callCount(), 1, "the asker got the continuation turn");
  assert.deepEqual(b.inbox.push.mock.calls, [], "the answering session's inbox got none");
  assert.deepEqual(a.send.mock.calls, [], "the asker's page got none of the feedback");
  assert.deepEqual(sentTypes(b), ["tasks", "tasks", "status"]);
});

test("C5: Merge as it is with no live asker: the turn lands in the answering session's inbox", () => {
  makePage("k-asker", { live: false });
  const b = makePage("k-answering");
  const card = seedReviewCard("k-asker");
  mergeOn(b, card);
  assert.equal(b.inbox.push.mock.callCount(), 1);
  assert.deepEqual(sentTypes(b), ["tasks", "tasks", "status"]);
});
