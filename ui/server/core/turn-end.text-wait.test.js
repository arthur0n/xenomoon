// The text wait (#153): the detection table, the pure decision, and the real hook (makeTurnEnd)
// over a fake inbox with a synchronous timer: one send-back, then the status line, never a loop,
// and the flow nudge keeps priority.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { textWaitLine, textWaitDecision, resultText, TEXT_WAIT_SENTENCE } =
  await import("./turn-end.text-wait.js");
const { makeTurnEnd, countPushes, nudgeText } = await import("./turn-end.js");
const { installFeatures } = await import("../start/install-features.js");

installFeatures();

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("./turn-end.text-wait.js").TextWait} TextWait */

const WAIT = "REPORT — one thing waits on you: restart this session";

test("textWaitLine: the lines that are a wait and the lines that are not", () => {
  /** @type {[unknown, string][]} */
  const table = [
    ["QUESTION — I need your answer:\nWhich way?", "QUESTION — I need your answer:"],
    ["BLOCKED — the build needs a token", "BLOCKED — the build needs a token"],
    [WAIT + "\nmore", WAIT],
    ["Report — Waits On You: a restart", "Report — Waits On You: a restart"],
    ["**QUESTION — pick one**", "QUESTION — pick one**"],
    ["\n\n  BLOCKED: no access", "BLOCKED: no access"],
    ["REPORT — nothing needed from you.\nThe question is closed.", ""],
    ["REPORT — I answered the question you asked.", ""],
    ["The QUESTION is open", ""],
    ["Questions answered: 3", ""],
    ["QUESTIONS were asked", ""],
    ["REPORT — done.\nwaits on you: nothing", ""],
    ["REPORT — done.\nNEEDS YOU: the restart of #84", "NEEDS YOU: the restart of #84"],
    ["REPORT — done.\n**NEEDS YOU:** pick a branch.", "NEEDS YOU:** pick a branch."],
    ["REPORT — done.\n```\nNEEDS YOU — a token\n```", "NEEDS YOU — a token"],
    ["REPORT — done.\nNEEDS YOU: nothing", ""],
    ["REPORT — done.\n**NEEDS YOU:** Nothing.", ""],
    ["REPORT — done.\nNEEDS YOU: `nothing`", ""],
    ["REPORT — done.\nNEEDS YOU:", ""],
    ["REPORT — done.\nneeds you: a token", ""],
    ["", ""],
    ["   \n  ", ""],
    [undefined, ""],
  ];
  for (const [text, want] of table) assert.equal(textWaitLine(text), want, String(text));
});

test("resultText: the success result's text, else empty", () => {
  assert.equal(resultText({ subtype: "success", result: WAIT }), WAIT);
  assert.equal(resultText({ subtype: "error_during_execution", result: WAIT }), "");
  assert.equal(resultText({ subtype: "success" }), "");
});

/** An open flow task of issue `n`. @param {string} n @param {object} [over] @returns {Task} */
const flowOf = (n, over = {}) => ({
  id: `f${n}`,
  title: `#${n} · plan`,
  owner: "agent",
  status: "in_progress",
  kind: "flow",
  flow: { issue: n, at: "plan", triage: 0, fix: 0, ...over },
  created: "",
});
/** An open board card. @type {Task} */
const card = { id: "q1", title: "which?", owner: "user", status: "pending", kind: "question", created: "" }; // prettier-ignore
const blockedRec = { key: "k", code: "c", text: "t", part: "merge", at: "x" };

/** @param {Partial<Parameters<typeof textWaitDecision>[0]>} over */
const decide = (over) =>
  textWaitDecision({ text: WAIT, tasks: [], pendingCards: 0, runningAgents: 0, sent: false, ...over }); // prettier-ignore

test("textWaitDecision: first a send-back, then the line; nothing when the owner has something to see", () => {
  assert.deepEqual(decide({}), { send: TEXT_WAIT_SENTENCE });
  assert.deepEqual(decide({ sent: true }), { line: WAIT });
  assert.equal(decide({ text: "REPORT — nothing needed from you." }), null);
  assert.equal(decide({ pendingCards: 1 }), null, "a page card is open");
  assert.equal(decide({ tasks: [card] }), null, "a board card is open");
  assert.deepEqual(decide({ tasks: [{ ...card, status: "done" }] }), { send: TEXT_WAIT_SENTENCE }); // prettier-ignore
  assert.equal(decide({ runningAgents: 1 }), null, "an agent runs");
  assert.equal(decide({ tasks: [flowOf("84", { blocked: blockedRec })] }), null, "an issue is blocked"); // prettier-ignore
});

/** An open owner task (ASYNC TODO) made at `ms`, about `issue` when given.
 * @param {number} ms @param {string} [issue] @returns {Task} */
const todo = (ms, issue) => ({
  id: `u${ms}`,
  title: "restart",
  owner: "user",
  status: "pending",
  created: new Date(ms).toISOString(),
  ...(issue ? { issue } : {}),
});

test("#287: an owner task made since the last turn end holds the wait about its issue, or a task with no issue", () => {
  const at = (/** @type {string} */ text, /** @type {Task[]} */ tasks) => decide({ text, tasks, since: 1_000 }); // prettier-ignore
  const send = { send: TEXT_WAIT_SENTENCE };
  const named = "REPORT — done.\nNEEDS YOU: restart for #84";
  assert.equal(at(named, [todo(2_000, "84")]), null, "same issue");
  assert.deepEqual(at(named, [todo(2_000, "85")]), send, "another issue");
  assert.equal(at(named, [todo(2_000)]), null, "a task with no issue");
  assert.deepEqual(at(named, [todo(500, "84")]), send, "older than the last turn end");
  assert.deepEqual(at(named, [{ ...todo(2_000, "84"), status: "done" }]), send, "done");
  assert.deepEqual(at(named, [{ ...todo(2_000, "84"), owner: "agent" }]), send, "an agent task");
  const bare = "REPORT — done.\nNEEDS YOU: a restart";
  assert.deepEqual(at(bare, [todo(2_000, "84")]), send, "a wait naming no issue: an issue task");
  assert.equal(at(bare, [todo(2_000)]), null, "a wait naming no issue: a no-issue task");
});

test("#265: built outside, a wait naming x#84 is not about the Build issue #84; naming #84 is", () => {
  const tasks = [flowOf("84", { at: "build" })];
  const said = (/** @type {string} */ text) => decide({ text, tasks, buildOutside: true });
  assert.equal(said("QUESTION — is #84 done?"), null);
  assert.deepEqual(said("QUESTION — is x#84 done?"), { send: TEXT_WAIT_SENTENCE });
});

test("#265: GitHub's acme/alpha-app#84 names issue 84, never the repo key alpha-app#84", () => {
  const tasks = [flowOf("84", { at: "build" })];
  const said = (/** @type {string} */ text) => decide({ text, tasks, buildOutside: true });
  assert.equal(said("QUESTION — is acme/alpha-app#84 merged?"), null);
  assert.deepEqual(said("QUESTION — is acme/alpha-app#85 merged?"), { send: TEXT_WAIT_SENTENCE });
});

/** The real hook with a synchronous timer; `end(text)` runs one clean main turn end.
 * @param {{ board?: Task[], textWait?: TextWait, now?: () => number }} [o] */
function hook(o = {}) {
  /** @type {string[]} */
  const sent = [];
  const inbox = countPushes({
    push: (/** @type {import("./stream.js").SDKUserMessage} */ m) => {
      const content = /** @type {{ text: string }[]} */ (m.message.content);
      sent.push(content[0]?.text ?? "");
    },
  });
  const textWait = o.textWait ?? { sent: false, line: "" };
  let scheduled = 0; // sends scheduled for after the grace, delivered or not
  const onTurnEnd = makeTurnEnd({
    readTasks: () => o.board ?? [],
    pending: { size: 0 },
    runningAgents: () => 0,
    inbox,
    busy: { value: false },
    abort: new AbortController(),
    later: (fn) => {
      scheduled += 1;
      fn();
    },
    textWait,
    ...(o.now ? { now: o.now } : {}),
  });
  /** @param {string} text */
  const end = (text) => {
    onTurnEnd(/** @type {any} */ ({ type: "result", subtype: "success", is_error: false, result: text })); // prettier-ignore
  };
  /** The owner types: one input, and the reset session-client-messages.js does. */
  const ownerTypes = () => {
    inbox.push(/** @type {any} */ ({ message: { content: [{ text: "owner" }] } }));
    Object.assign(textWait, { sent: false, line: "" });
  };
  return { sent, end, textWait, ownerTypes, scheduled: () => scheduled };
}

test("real hook: a text wait is sent back once, then stands as the line; never a second send-back", () => {
  const { sent, end, textWait } = hook();
  end(WAIT);
  assert.deepEqual(sent, [TEXT_WAIT_SENTENCE]);
  assert.equal(textWait.line, "", "the first turn end only sends back");
  end(WAIT);
  end(WAIT);
  assert.deepEqual(sent, [TEXT_WAIT_SENTENCE], "once only");
  assert.equal(textWait.line, WAIT);
  end("REPORT — nothing needed from you.");
  assert.equal(textWait.line, "", "the wait is gone from the text");
});

test("real hook (#287): an owner task made this turn holds the wait; one made before the last turn end does not, and the send-back goes once", () => {
  const text = "REPORT — done.\nNEEDS YOU: restart for #84";
  let t = 1_000; // the hook is made at 1000; each turn end is 1000 later
  const now = () => t;
  const held = hook({ board: [todo(1_500, "84")], now });
  t = 2_000;
  held.end(text);
  assert.deepEqual(held.sent, [], "made after the last turn end: held");
  t = 1_000;
  const old = hook({ board: [todo(500, "84")], now });
  t = 2_000;
  old.end(text);
  t = 3_000;
  old.end(text);
  assert.deepEqual(old.sent, [TEXT_WAIT_SENTENCE], "older: sent back once only");
  assert.equal(old.textWait.line, "NEEDS YOU: restart for #84");
});

test("real hook: the owner's message re-arms the send-back and clears the line", () => {
  const { sent, end, textWait, ownerTypes } = hook();
  end(WAIT);
  end(WAIT);
  ownerTypes();
  assert.equal(textWait.line, "");
  end(WAIT);
  assert.deepEqual(sent.filter((t) => t === TEXT_WAIT_SENTENCE).length, 2);
});

test("real hook: the flow nudge keeps priority; the text wait is not sent on the same turn end", () => {
  const { sent, end, scheduled } = hook({ board: [flowOf("84")] });
  end(WAIT);
  assert.deepEqual(sent, [nudgeText("84")]);
  assert.equal(scheduled(), 1, "only the flow nudge is scheduled");
  end(WAIT); // the same issue state: no second flow nudge, so the text wait goes now
  assert.deepEqual(sent, [nudgeText("84"), TEXT_WAIT_SENTENCE]);
});
