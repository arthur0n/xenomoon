// The browser reply branch of handleClientMessage: a reply resolves its open interaction and
// removes it through removePending, so the holder's activitySeq moves (the status endpoint, #60).
// Static imports HOIST above any statement, so the env must be set via a dynamic import chain —
// config.js resolves a domain at import time and an unbound trunk would throw before the tests run.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
// A project dir that does not exist, so the task store reads an empty board and never writes
// (only the board task_update tests below seed it, and they remove it again).
const NO_PROJECT = path.join(os.tmpdir(), `xenomoon-no-project-${process.pid}-${Date.now()}`);
process.env.GAME_DIR = NO_PROJECT;
const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const { handleClientMessage } = await import("./session-client-messages.js");
const { needsSetup } = await import("./first-boot.js");
const { createChatWindow } = await import("./chat-window.js");
const { trackSession, untrackSession } = await import("./registry.js");

/** @typedef {import("./session-client-messages.js").PendingHolder} PendingHolder */
/** @typedef {import("./session.js").SessionState} SessionState */

/** The boot mark of the server run that raised the open interaction (connection.js BOOT). */
const BOOT_B = "boot-B";

/** A holder with one open interaction (id 7, raised under BOOT_B) plus the minimal other deps the handler takes. */
function makeDeps() {
  const resolve = mock.fn();
  /** @type {PendingHolder} */
  const holder = {
    pending: new Map([
      [7, { type: "permission", resolve, msg: { type: "permission", id: 7, boot: BOOT_B } }],
    ]),
    activitySeq: 0,
    chat: createChatWindow(),
  };
  const deps = {
    log: mock.fn(),
    send: mock.fn(),
    inbox: { push: mock.fn() },
    holder,
    session: /** @type {SessionState} */ (/** @type {unknown} */ ({})),
  };
  return { deps, holder, resolve };
}

/** @param {number} id @param {unknown} payload @param {string} [boot] */
const reply = (id, payload, boot = BOOT_B) =>
  Buffer.from(JSON.stringify({ type: "reply", id, boot, payload }));

test("a reply for a known id resolves with the payload, removes the entry and raises activitySeq", () => {
  const { deps, holder, resolve } = makeDeps();
  handleClientMessage(reply(7, { allow: true }), deps);
  assert.equal(resolve.mock.callCount(), 1);
  assert.deepEqual(resolve.mock.calls[0]?.arguments, [{ allow: true }]);
  assert.equal(holder.pending.has(7), false);
  assert.ok(holder.activitySeq > 0);
});

test("a reply for an unknown id leaves pending and activitySeq unchanged", () => {
  const { deps, holder, resolve } = makeDeps();
  handleClientMessage(reply(99, { allow: true }), deps);
  assert.equal(resolve.mock.callCount(), 0);
  assert.deepEqual([...holder.pending.keys()], [7]);
  assert.equal(holder.activitySeq, 0);
});

// #115: ids restart from 1 after a server restart, so a reply queued on a card from an earlier run
// (another boot) must not resolve the new request that reuses its id.
for (const [what, boot] of [
  ["another boot", "boot-A"],
  ["no boot", undefined],
]) {
  test(`a reply with the right id but ${what} resolves nothing and the card stays pending`, () => {
    const { deps, holder, resolve } = makeDeps();
    handleClientMessage(
      Buffer.from(JSON.stringify({ type: "reply", id: 7, boot, payload: { allow: true } })),
      deps,
    );
    assert.equal(resolve.mock.callCount(), 0);
    assert.deepEqual([...holder.pending.keys()], [7]);
    assert.equal(holder.activitySeq, 0);
  });
}

/** @param {unknown} m */
const raw = (m) => Buffer.from(JSON.stringify(m));

test("a user_input adds its trimmed text to the chat window as a user item", () => {
  const { deps, holder } = makeDeps();
  handleClientMessage(raw({ type: "user_input", text: " hi " }), deps);
  assert.deepEqual(holder.chat.items(), [{ role: "user", text: "hi" }]);
});

test("a user_input resets the session's text wait: no line, the send-back armed again (#153)", () => {
  const { deps, holder } = makeDeps();
  holder.textWait = { sent: true, line: "BLOCKED — a token" };
  handleClientMessage(raw({ type: "user_input", text: "here it is" }), deps);
  assert.deepEqual(holder.textWait, { sent: false, line: "" });
});

test("a user_input with empty or whitespace text adds no chat item", () => {
  const { deps, holder } = makeDeps();
  handleClientMessage(raw({ type: "user_input", text: "" }), deps);
  handleClientMessage(raw({ type: "user_input", text: "  \n " }), deps);
  assert.deepEqual(holder.chat.items(), []);
});

test("a reply and a compact add no chat item", () => {
  const { deps, holder } = makeDeps();
  handleClientMessage(reply(7, { allow: true }), deps);
  handleClientMessage(raw({ type: "compact" }), deps);
  assert.deepEqual(holder.chat.items(), []);
});

// #127: a policy is echoed through the session's send (ls.send, session.js bindSocket), so a page
// that showed its own pick converges to the server's even when the pick lands after a resync.
test("a policy in POLICIES is applied and the applied value is sent back on the session's send", () => {
  const { deps } = makeDeps();
  deps.session.policy = "ask";
  handleClientMessage(raw({ type: "policy", value: "all" }), deps);
  assert.equal(deps.session.policy, "all");
  assert.deepEqual(
    deps.send.mock.calls.map((c) => /** @type {unknown} */ (c.arguments[0])),
    [{ type: "policy", value: "all" }],
  );
});

test("a refused policy leaves the session unchanged and sends the current value back", () => {
  const { deps } = makeDeps();
  deps.session.policy = "edits";
  handleClientMessage(raw({ type: "policy", value: "bogus" }), deps);
  assert.equal(deps.session.policy, "edits");
  assert.deepEqual(
    deps.send.mock.calls.map((c) => /** @type {unknown} */ (c.arguments[0])),
    [{ type: "policy", value: "edits" }],
  );
});

// #222: the owner's switch click sets only booleans on this session and sends the snapshot back.
test("owner_rules sets the session's switches and sends the snapshot; a non-boolean is ignored", () => {
  const { deps, holder } = makeDeps();
  handleClientMessage(raw({ type: "owner_rules", findings: true }), deps);
  handleClientMessage(raw({ type: "owner_rules", design: "yes", findings: 1 }), deps);
  assert.deepEqual(holder.ownerRules, { findings: true, design: false, lines: [] });
  assert.deepEqual(
    deps.send.mock.calls.map((c) => /** @type {unknown} */ (c.arguments[0])),
    [
      { type: "ownerRules", findings: true, design: false, lines: [] },
      { type: "ownerRules", findings: true, design: false, lines: [] },
    ],
  );
});

const { validCid } = await import("./session-client-messages.js");
const CID = "a1b2-C3_d4";

/** The user_ack messages the handler sent. @param {{ send: { mock: { calls: { arguments: unknown[] }[] } } }} deps
 * @returns {unknown[]} */
const acksSent = (deps) =>
  deps.send.mock.calls
    .map((c) => c.arguments[0])
    .filter((m) => /** @type {{ type?: string }} */ (m)?.type === "user_ack");

test("a user_input with a valid cid records it in the window item and sends one user_ack after queueing the turn", () => {
  const { deps, holder } = makeDeps();
  const order = /** @type {string[]} */ ([]);
  deps.inbox.push.mock.mockImplementation(() => {
    order.push("push");
  });
  deps.send.mock.mockImplementation((/** @type {{ type: string }} */ m) => {
    if (m.type === "user_ack") order.push("ack");
  });
  handleClientMessage(raw({ type: "user_input", text: " hi ", cid: CID }), deps);
  assert.deepEqual(holder.chat.items(), [{ role: "user", text: "hi", cid: CID }]);
  assert.equal(deps.inbox.push.mock.callCount(), 1);
  assert.deepEqual(acksSent(deps), [{ type: "user_ack", cid: CID }]);
  assert.deepEqual(order, ["push", "ack"]);
});

test("a user_input without a cid is accepted, its item has no cid and no ack goes out", () => {
  const { deps, holder } = makeDeps();
  handleClientMessage(raw({ type: "user_input", text: "hi" }), deps);
  assert.equal(deps.inbox.push.mock.callCount(), 1);
  assert.deepEqual(holder.chat.items(), [{ role: "user", text: "hi" }]);
  assert.deepEqual(acksSent(deps), []);
});

test("a user_input with an invalid cid is accepted, its item has no cid and no ack goes out", () => {
  for (const bad of /** @type {unknown[]} */ (["x".repeat(65), "a b", "a/b", "é", 42, ""])) {
    const { deps, holder } = makeDeps();
    handleClientMessage(raw({ type: "user_input", text: "hi", cid: bad }), deps);
    assert.equal(deps.inbox.push.mock.callCount(), 1, String(bad));
    assert.deepEqual(holder.chat.items(), [{ role: "user", text: "hi" }], String(bad));
    assert.deepEqual(acksSent(deps), [], String(bad));
  }
});

test("an image-only user_input with a valid cid is acked and adds no window item", () => {
  const { deps, holder } = makeDeps();
  const images = [{ media_type: "image/png", data: "AAAA" }];
  handleClientMessage(raw({ type: "user_input", text: "", images, cid: CID }), deps);
  assert.equal(deps.inbox.push.mock.callCount(), 1);
  assert.deepEqual(holder.chat.items(), []);
  assert.deepEqual(acksSent(deps), [{ type: "user_ack", cid: CID }]);
});

test("validCid accepts 1-64 characters of [A-Za-z0-9_-] and nothing else", () => {
  /** @type {[unknown, string | undefined][]} */
  const table = [
    ["a", "a"],
    ["x".repeat(64), "x".repeat(64)],
    ["550e8400-e29b-41d4-a716-446655440000", "550e8400-e29b-41d4-a716-446655440000"],
    ["A_b-9", "A_b-9"],
    ["", undefined],
    ["x".repeat(65), undefined],
    ["a b", undefined],
    ["a.b", undefined],
    ["a\n", undefined],
    [42, undefined],
    [null, undefined],
    [undefined, undefined],
    [{}, undefined],
  ];
  for (const [input, want] of table) assert.equal(validCid(input), want, String(input));
});

// Board task_update (#108): the browser is the owner's path. It may remove an open flow task,
// never edit it, and it accepts only the ops the board really sends (update, remove).
const store = await import("../features/tasks/tasks-store.js");

/** Seed one open flow task (#84, id t1) in the scratch project, run `fn`, then wipe the board.
 * @param {() => void} fn */
function withFlowTask(fn) {
  try {
    store.applyTaskOp({ op: "flow", issue: 84, _by: "main" }, "now");
    fn();
  } finally {
    rmSync(NO_PROJECT, { recursive: true, force: true });
  }
}

test("task_update remove from the browser removes an open flow task (the owner's origin)", () => {
  withFlowTask(() => {
    const { deps } = makeDeps();
    assert.equal(store.readTasks()[0]?.kind, "flow");
    handleClientMessage(raw({ type: "task_update", op: "remove", id: "t1" }), deps);
    assert.deepEqual(store.readTasks(), []);
  });
});

test("task_update update from the browser leaves an open flow task unchanged (status, title, note)", () => {
  withFlowTask(() => {
    const { deps } = makeDeps();
    const before = JSON.stringify(store.readTasks());
    for (const extra of [{ status: "done" }, { title: "renamed" }, { note: "n" }]) {
      handleClientMessage(raw({ type: "task_update", op: "update", id: "t1", ...extra }), deps);
    }
    assert.equal(JSON.stringify(store.readTasks()), before);
  });
});

test("task_update refused for the owner: the page is told which card (task_refused) before the status line (#164)", () => {
  withFlowTask(() => {
    const { deps } = makeDeps();
    handleClientMessage(raw({ type: "task_update", op: "update", id: "t1", answer: "x" }), deps);
    const sent = /** @type {{ type: string, id?: string }[]} */ (
      deps.send.mock.calls.map((c) => /** @type {unknown} */ (c.arguments[0]))
    );
    assert.deepEqual(
      sent.map((m) => m.type),
      ["tasks", "task_refused", "status"],
    );
    assert.equal(sent[1]?.id, "t1");
  });
});

test("task_update with an op the browser never sends (flow, add, objective, complete_open) is ignored", () => {
  withFlowTask(() => {
    const { deps } = makeDeps();
    const before = JSON.stringify(store.readTasks());
    handleClientMessage(raw({ type: "task_update", op: "flow", issue: 84, to: "direction" }), deps);
    handleClientMessage(raw({ type: "task_update", op: "add", title: "forged" }), deps);
    handleClientMessage(raw({ type: "task_update", op: "objective", title: "aim" }), deps);
    handleClientMessage(raw({ type: "task_update", op: "complete_open" }), deps);
    assert.equal(JSON.stringify(store.readTasks()), before);
  });
});

test("task_update answer from the browser on the wait card records the owner's answer; the issue then leaves the wait", () => {
  withFlowTask(() => {
    const { deps } = makeDeps();
    const why = "The owner must choose.";
    store.applyTaskOp({ op: "flow", issue: 84, to: "waiting-owner", why, _by: "main" }, "now");
    const card = store.openWaitCard(store.readTasks(), 84);
    assert.ok(card);
    const label = "Go on at Screening";
    assert.deepEqual(card.options?.[0], { label, meaning: "keeps every approval" });
    const msg = { type: "task_update", op: "update", id: card.id, answer: label };
    handleClientMessage(raw(msg), deps);
    assert.equal(store.openWaitCard(store.readTasks(), 84), undefined);
    assert.equal(store.readTasks().find((t) => t.id === card.id)?.status, "done");
    // #153: the pick is the move; the orchestrator's turn says what it did, not what to move.
    assert.equal(store.readTasks()[0]?.flow?.at, "screening");
    const turn = JSON.stringify(deps.inbox.push.mock.calls[0]?.arguments[0]);
    assert.match(turn, /The wait is answered\. The pick moved #84\. #84 is at Screening/);
    assert.doesNotMatch(turn, /move #84 with/);
    const before = JSON.stringify(store.readTasks());
    handleClientMessage(raw(msg), deps);
    assert.equal(JSON.stringify(store.readTasks()), before, "a second answer changes nothing");
    assert.equal(deps.inbox.push.mock.callCount(), 1);
  });
});

const { answerTurn } = await import("./session-client-messages.js");
/** @typedef {import("../../lib/types.js").Task} Task */
/** @param {Partial<Task>} t */
const turnText = (t) => {
  const c = answerTurn(/** @type {Task} */ ({ id: "t1", title: "Q", answer: "A", ...t })).message
    .content;
  return Array.isArray(c) && c[0]?.type === "text" ? c[0].text : "";
};

test("answerTurn tells the orchestrator a setup answer's outcome, and no other task's note", () => {
  assert.match(
    turnText({ preset: "way", note: "Not recorded: x." }),
    /Answer: A\n\nSetup: Not recorded: x\./,
  );
  assert.match(turnText({ preset: "go-live", note: "Recorded: y." }), /Setup: Recorded: y\./);
  assert.doesNotMatch(turnText({ preset: "way" }), /Setup:/);
  assert.doesNotMatch(turnText({ note: "Not recorded: x." }), /Setup:/);
});

// Runs before the start test below: the setup of this process's project starts only once.
test("start_setup on an ended session (closed inbox) marks nothing, pushes nothing and tells no page", () => {
  mkdirSync(NO_PROJECT, { recursive: true });
  writeFileSync(path.join(NO_PROJECT, "CLAUDE.md"), "# p\n");
  const page = mock.fn();
  const tracked = /** @type {import("./connection.js").LiveSession} */ (
    /** @type {unknown} */ ({ send: page })
  );
  trackSession(tracked);
  try {
    const { deps } = makeDeps();
    const ended = { ...deps, inbox: { push: deps.inbox.push, closed: true } };
    handleClientMessage(Buffer.from(JSON.stringify({ type: "start_setup" })), ended);
    assert.equal(deps.inbox.push.mock.callCount(), 0);
    assert.equal(needsSetup(), true);
    assert.equal(existsSync(path.join(NO_PROJECT, ".xenomoon", "settings.json")), false);
    assert.equal(page.mock.callCount(), 0);
    assert.equal(deps.send.mock.callCount(), 0);
  } finally {
    untrackSession(tracked);
    rmSync(NO_PROJECT, { recursive: true, force: true });
  }
});

test("start_setup injects the onboarding turn into the sending session once, and every connected page is told setup_started", () => {
  mkdirSync(NO_PROJECT, { recursive: true });
  writeFileSync(path.join(NO_PROJECT, "CLAUDE.md"), "# p\n");
  // Two connected pages of this project (the registry's tracked sessions), as their send sees it.
  const pages = [mock.fn(), mock.fn()];
  const tracked = pages.map(
    (send) =>
      /** @type {import("./connection.js").LiveSession} */ (/** @type {unknown} */ ({ send })),
  );
  for (const ls of tracked) trackSession(ls);
  try {
    const { deps } = makeDeps();
    const other = makeDeps().deps;
    handleClientMessage(Buffer.from(JSON.stringify({ type: "start_setup" })), deps);
    assert.equal(deps.inbox.push.mock.callCount(), 1);
    /** @type {unknown} */
    const pushed = deps.inbox.push.mock.calls[0]?.arguments[0];
    const turn = /** @type {{ message: { content: Array<{ text: string }> } }} */ (pushed);
    assert.match(turn.message.content[0]?.text ?? "", /^\[First boot\]/);
    for (const send of pages) {
      assert.deepEqual(
        send.mock.calls.map((c) => /** @type {unknown} */ (c.arguments[0])),
        [{ type: "setup_started" }],
      );
    }
    // A second click, on this page or another, starts nothing and tells no page again.
    handleClientMessage(Buffer.from(JSON.stringify({ type: "start_setup" })), deps);
    handleClientMessage(Buffer.from(JSON.stringify({ type: "start_setup" })), other);
    assert.equal(deps.inbox.push.mock.callCount(), 1);
    assert.equal(other.inbox.push.mock.callCount(), 0);
    for (const send of pages) assert.equal(send.mock.callCount(), 1);
    // ...but each requester alone is answered, so its button does not stay disabled.
    for (const d of [deps, other]) {
      assert.deepEqual(
        d.send.mock.calls.map((c) => /** @type {unknown} */ (c.arguments[0])),
        [{ type: "setup_started" }],
      );
    }
  } finally {
    for (const ls of tracked) untrackSession(ls);
    rmSync(NO_PROJECT, { recursive: true, force: true });
  }
});

test('task_update: the owner\'s "Merge as it is" sends no answer turn while the card stays open (#164)', () => {
  withFlowTask(() => {
    const { deps } = makeDeps();
    const tasks = store.readTasks();
    const flow = { ...tasks[0]?.flow, at: "publish", fix: 0, prFix: 3, review: { head: "ab".repeat(20), counts: { p0: 0, p1: 1, p2: 0, p3: 0 }, text: "## [P1] x" } }; // prettier-ignore
    writeFileSync(path.join(NO_PROJECT, ".xenomoon", "tasks.json"), JSON.stringify([{ ...tasks[0], flow }])); // prettier-ignore
    store.applyTaskOp({ op: "flow", issue: 84, to: "fix", _by: "main" }, "now");
    const card = store.openWaitCard(store.readTasks(), 84);
    assert.ok(card?.findings);
    handleClientMessage(raw({ type: "task_update", op: "update", id: card.id, answer: "Merge as it is" }), deps); // prettier-ignore
    assert.equal(deps.inbox.push.mock.callCount(), 0);
    assert.equal(store.openWaitCard(store.readTasks(), 84)?.id, card.id);
    const sent = /** @type {{ type: string, text?: string }[]} */ (deps.send.mock.calls.map((c) => /** @type {unknown} */ (c.arguments[0]))); // prettier-ignore
    assert.ok(sent.some((m) => m.type === "status" && /^Merge as it is: nothing was accepted/.test(m.text ?? ""))); // prettier-ignore
  });
});
