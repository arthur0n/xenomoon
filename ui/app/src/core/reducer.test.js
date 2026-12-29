// The browser fold of the card messages (ask, form, design, permission; #113, #127): the fields a
// card needs are kept, and a replay follows the admitCard rule (same message: nothing
// changes; same id, other message: the old card settles, the new one appends). The reducer is pure
// and DOM-free: called directly on a state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reduce } from "./reducer.js";
import { initialState } from "./state.js";
import { markSending } from "./card-reply.js";
import { cardView } from "../features/approvals/card-view.js";
import { createTimeline } from "../../../lib/chat-timeline.js";

/** @typedef {import("../../../lib/types.js").ServerMsg} ServerMsg */

/** @param {string} id @returns {ServerMsg} */
const designMsg = (id) =>
  /** @type {ServerMsg} */ (
    /** @type {unknown} */ ({ type: "design", id, agent: "main", input: {} })
  );
/** @param {string} id @returns {ServerMsg} */
const formMsg = (id) =>
  /** @type {ServerMsg} */ (
    /** @type {unknown} */ ({ type: "form", id, agent: "main", input: { title: "t" } })
  );

void test("a design message adds one approval with kind design", () => {
  const s = reduce(initialState(), designMsg("d1"));
  assert.equal(s.approvals.length, 1);
  assert.equal(s.approvals[0]?.id, "d1");
  assert.equal(s.approvals[0]?.kind, "design");
});

void test("the same design id a second time (replay after reconnect) leaves one", () => {
  const once = reduce(initialState(), designMsg("d1"));
  const twice = reduce(once, designMsg("d1"));
  assert.equal(twice.approvals.length, 1);
  assert.equal(twice, once);
});

void test("a design message does not disturb a form approval with another id", () => {
  const withForm = reduce(initialState(), formMsg("f1"));
  const both = reduce(withForm, designMsg("d1"));
  assert.equal(both.approvals.length, 2);
  assert.deepEqual(
    both.approvals.map((a) => [a.id, a.kind]),
    [
      ["f1", "form"],
      ["d1", "design"],
    ],
  );
  assert.equal(both.approvals[0], withForm.approvals[0]);
});

/** @param {Record<string, unknown>} m @returns {ServerMsg} */
const msg = (m) => /** @type {ServerMsg} */ (/** @type {unknown} */ (m));
const perm = (id = 1, boot = "b1", extra = {}) =>
  msg({ type: "permission", id, boot, toolName: "Write", input: { file_path: "/a" }, ...extra });

void test("each kind keeps boot, agent, replay and its content", () => {
  const ask = msg({
    type: "ask",
    id: 1,
    boot: "b1",
    agent: "dev",
    input: { questions: [{ q: 1 }] },
  });
  const form = msg({ type: "form", id: 2, boot: "b1", input: { title: "t" } });
  const design = msg({ type: "design", id: 3, boot: "b1", input: { pass: "plan" } });
  const s = [ask, form, design].reduce(reduce, initialState());
  const [a, f, d] = s.approvals;
  assert.equal(a?.boot, "b1");
  assert.equal(a?.agent, "dev");
  assert.deepEqual(a?.questions, [{ q: 1 }]);
  assert.equal(a?.replay, JSON.stringify(ask));
  assert.deepEqual(f?.form, { title: "t" });
  assert.deepEqual(d?.design, { pass: "plan" });
  assert.equal(d?.replay, JSON.stringify(design));
});

void test("a permission keeps toolName, input and reason; no reason means no field", () => {
  const s = reduce(reduce(initialState(), perm(1, "b1", { reason: "outside root" })), perm(2));
  assert.equal(s.approvals[0]?.toolName, "Write");
  assert.deepEqual(s.approvals[0]?.toolInput, { file_path: "/a" });
  assert.equal(s.approvals[0]?.reason, "outside root");
  assert.equal("reason" in (s.approvals[1] ?? {}), false);
});

void test("the same permission message again keeps the state reference", () => {
  const once = reduce(initialState(), perm());
  assert.equal(reduce(once, perm()), once);
});

void test("another message under a pending id settles the old card and appends the new", () => {
  const s0 = reduce(reduce(initialState(), formMsg("f1")), perm(1, "b1"));
  const s1 = reduce(s0, perm(1, "b2"));
  assert.equal(s1.approvals.length, 3);
  assert.equal(s1.approvals[0], s0.approvals[0]);
  assert.deepEqual(s1.approvals[1]?.settled, { note: "Replaced by a newer screen" });
  assert.equal(s1.approvals[2]?.boot, "b2");
  assert.equal(s1.approvals[2]?.settled, undefined);
});

void test("a replay after a local settle appends a new pending card with a new key", () => {
  const s0 = reduce(initialState(), perm());
  const old = /** @type {import("./state.js").Approval} */ (s0.approvals[0]);
  const settled = { ...s0, approvals: [{ ...old, settled: { note: "Allowed" } }] };
  const s1 = reduce(settled, perm());
  assert.equal(s1.approvals.length, 2);
  assert.equal(s1.approvals[1]?.settled, undefined);
  assert.notEqual(s1.approvals[1]?.key, old.key);
  assert.deepEqual(s1.approvals[0]?.settled, { note: "Allowed" });
});

// #176: a card's place is its chat entry, stamped by the server (createTimeline is deliver's stamp).
/** A fresh session timeline whose clock ticks 10 ms a message; `live` stamps and narrows. */
function liveTimeline() {
  let t = 0;
  const tl = createTimeline({ now: () => (t += 10) });
  /** @param {ServerMsg} m @returns {ServerMsg} */
  const live = (m) => msg(tl.stamp(/** @type {{ type: string }} */ (m)));
  return live;
}
const status = msg({ type: "status", text: "s" });

void test("a card's entry takes its stamped place in the chat, also when it arrives after later ones; a replay keeps it", () => {
  const live = liveTimeline();
  const card = live(perm(1)); // stamped first, delivered second
  const s = [live(status), card, live(status)].reduce(reduce, initialState());
  assert.deepEqual(s.chat.map((e) => [e.kind, e.seq]), [["card", 1], ["banner", 2], ["banner", 3]]); // prettier-ignore
  assert.equal(reduce(s, live(perm(1))), s); // the replay is stamped with the same entry
});

void test("user_ack: the pending turn leaves and the server's entry takes its place with this page's pictures", () => {
  const start = { ...initialState(), pendingTurns: [{ cid: "c1", text: "look", images: ["data:a"] }] }; // prettier-ignore
  const s = reduce(start, liveTimeline()(msg({ type: "user_ack", cid: "c1", text: "look" })));
  assert.deepEqual(s.pendingTurns, []);
  assert.deepEqual(s.chat, [{ kind: "user", cid: "c1", text: "look", images: ["data:a"], at: 10, seq: 1 }]); // prettier-ignore
});

void test("user_ack with a cid this page never sent: a new owner entry, and the pending turn of the same text stays", () => {
  const start = { ...initialState(), pendingTurns: [{ cid: "c1", text: "look", images: ["data:a"] }] }; // prettier-ignore
  const s = reduce(start, liveTimeline()(msg({ type: "user_ack", cid: "srv-1", text: "look" })));
  assert.equal(s.pendingTurns, start.pendingTurns);
  assert.deepEqual(s.chat, [{ kind: "user", cid: "srv-1", text: "look", at: 10, seq: 1 }]);
});

void test("a history holding a pending pictures-only turn moves its pictures onto the entry before the turn leaves", () => {
  const start = { ...initialState(), pendingTurns: [{ cid: "c1", text: "", images: ["data:a"] }] }; // prettier-ignore
  const history = msg({ type: "history", entries: [{ kind: "user", cid: "c1", text: "", at: 5, seq: 1 }] }); // prettier-ignore
  const s = reduce(start, history);
  assert.deepEqual(s.pendingTurns, []);
  assert.deepEqual(s.chat, [{ kind: "user", cid: "c1", text: "", images: ["data:a"], at: 5, seq: 1 }]); // prettier-ignore
});

void test("a history merges its entries by place: cards and banners keep theirs, nothing is replaced", () => {
  const live = liveTimeline();
  const s0 = [live(status), live(perm(1)), live(status)].reduce(reduce, initialState());
  const history = msg({ type: "history", entries: [{ kind: "agent", who: "main", text: "x", at: 15, seq: 9 }] }); // prettier-ignore
  const s1 = reduce(s0, history);
  assert.deepEqual(s1.chat.map((e) => e.kind), ["banner", "agent", "card", "banner"]); // prettier-ignore
  assert.equal(s1.approvals, s0.approvals);
  assert.equal(reduce(s1, history), s1); // an equal history keeps every reference
});

void test("keys stay unique and stable across a restart that reuses the id", () => {
  const steps = [perm(1, "b1"), perm(1, "b2"), perm(1, "b1"), perm(1, "b2", { reason: "r" })];
  /** @type {string[][]} */
  const seen = [];
  const s = steps.reduce((acc, m) => {
    const next = reduce(acc, m);
    seen.push(next.approvals.map((a) => a.key));
    return next;
  }, initialState());
  const keys = s.approvals.map((a) => a.key);
  assert.equal(new Set(keys).size, 4);
  for (const ks of seen) assert.deepEqual(ks, keys.slice(0, ks.length));
});

// #107: the thinking line and the denied banner keep the full value; the views shorten and cut it.
const LONG = `/p/${"deep/".repeat(20)}file.js`;
/** @param {Record<string, unknown>} block */
const toolUse = (block) =>
  msg({ type: "event", message: { type: "assistant", message: { content: [block] } } });

void test("the thinking line keeps the verb, the full detail and whether it is cut at its end", () => {
  const read = reduce(
    initialState(),
    toolUse({ type: "tool_use", id: "r", name: "Read", input: { file_path: LONG } }),
  );
  assert.deepEqual(read.thinking, { active: true, label: "Read", detail: LONG, endCut: false });
  const cmd = `ls ${LONG}`;
  const bash = reduce(
    initialState(),
    toolUse({ type: "tool_use", id: "b", name: "Bash", input: { command: cmd } }),
  );
  assert.deepEqual(bash.thinking, { active: true, label: "Bash", detail: cmd, endCut: true });
  const desc = `review ${LONG}`;
  const input = { subagent_type: "developer", description: desc };
  const spawn = reduce(
    initialState(),
    toolUse({ type: "tool_use", id: "s", name: "Agent", input }),
  );
  assert.deepEqual(spawn.thinking, { active: true, label: "Spawn", detail: desc, endCut: true });
});

void test("a background denial's banner keeps the full target and is marked as holding paths", () => {
  const denied = { type: "permission_denied", toolName: "Write", target: LONG, background: true };
  const s = reduce(initialState(), liveTimeline()(msg({ ...denied, agent: "developer" })));
  const banner = s.chat.at(-1);
  assert.equal(banner?.text?.includes(`on \`${LONG}\``), true, banner?.text);
  assert.equal(banner?.paths, true);
});

void test("#156 a session message keeps id and key; one with no key keeps the held key", () => {
  const a = reduce(initialState(), { type: "session", id: "i1", key: "k1" });
  assert.deepEqual([a.session.id, a.session.key], ["i1", "k1"]);
  const b = reduce(a, { type: "session", id: "i2" });
  assert.deepEqual([b.session.id, b.session.key], ["i2", "k1"]);
  const c = reduce(initialState(), { type: "session", id: null, key: "k0" });
  assert.deepEqual([c.session.id, c.session.key], [null, "k0"]);
});

void test("#156 session_closed holds the reason, clears running and busy, keeps id and key", () => {
  const live = {
    ...reduce(initialState(), { type: "session", id: "i1", key: "k1" }),
    busy: true,
    running: [{ id: "a", label: "a", desc: "", started: 0, background: false }],
  };
  const s = reduce(live, { type: "session_closed", reason: "stopped" });
  assert.equal(s.session.closed, "stopped");
  assert.equal(s.busy, false);
  assert.deepEqual(s.running, []);
  assert.deepEqual([s.session.id, s.session.key], ["i1", "k1"]);
  for (const reason of /** @type {const} */ (["replaced", "gone"])) {
    assert.equal(reduce(live, { type: "session_closed", reason }).session.closed, reason);
  }
});

const ended = msg({ type: "session_closed", reason: "stopped" });
const SETTLED_NOTE = "The session ended";

void test("#156 session_closed settles an open permission card with the note", () => {
  const open = reduce(initialState(), perm());
  assert.equal(open.approvals[0]?.settled, undefined);
  for (const reason of /** @type {const} */ (["stopped", "replaced", "gone"])) {
    const s = reduce(open, { type: "session_closed", reason });
    assert.equal(s.approvals[0]?.settled?.note, SETTLED_NOTE, reason);
  }
});

void test("#156 session_closed settles a card that was sending: settled and locked", () => {
  const open = reduce(initialState(), perm());
  const key = open.approvals[0]?.key ?? "";
  const reply = /** @type {import("../../../lib/types.js").Reply} */ (
    /** @type {unknown} */ ({ behavior: "allow" })
  );
  const sending = markSending(open, key, reply, "Allowed");
  assert.equal(
    cardView(/** @type {import("./state.js").Approval} */ (sending.approvals[0])).state,
    "sending",
  );
  const s = reduce(sending, ended);
  assert.equal(s.approvals[0]?.settled?.note, SETTLED_NOTE);
  const view = cardView(/** @type {import("./state.js").Approval} */ (s.approvals[0]));
  assert.deepEqual([view.state, view.note, view.locked], ["settled", SETTLED_NOTE, true]);
});

void test("#156 session_closed settles an ask, a form and a design card", () => {
  const ask = msg({ type: "ask", id: 1, boot: "b1", input: { questions: [{ q: 1 }] } });
  const form = msg({ type: "form", id: 2, boot: "b1", input: { title: "t" } });
  const design = msg({ type: "design", id: 3, boot: "b1", input: { pass: "plan" } });
  const open = [ask, form, design].reduce(reduce, initialState());
  const s = reduce(open, ended);
  assert.deepEqual(
    s.approvals.map((a) => [a.kind, a.settled?.note]),
    [
      ["ask", SETTLED_NOTE],
      ["form", SETTLED_NOTE],
      ["design", SETTLED_NOTE],
    ],
  );
});

void test("#156 session_closed keeps the note of a card that was already settled", () => {
  const replaced = [perm(1, "b1"), perm(1, "b1", { input: { file_path: "/b" } })].reduce(
    reduce,
    initialState(),
  );
  assert.equal(replaced.approvals[0]?.settled?.note, "Replaced by a newer screen");
  const s = reduce(replaced, ended);
  assert.equal(s.approvals[0]?.settled?.note, "Replaced by a newer screen");
  assert.equal(s.approvals[0], replaced.approvals[0]);
  assert.equal(s.approvals[1]?.settled?.note, SETTLED_NOTE);
});

void test("#156 session_closed with no open card keeps the same approvals array", () => {
  const empty = initialState();
  assert.equal(reduce(empty, ended).approvals, empty.approvals);
  const settled = reduce([perm(1), perm(1, "b1", { input: {} })].reduce(reduce, empty), ended);
  assert.equal(reduce(settled, ended).approvals, settled.approvals);
});

/** A turn's end as the SDK sends it: the cost is a counter of the session.
 * @param {number} cost @param {string} [id] @returns {ServerMsg} */
const resultMsg = (cost, id = "s1") => ({
  type: "event",
  message: { type: "result", subtype: "success", session_id: id, total_cost_usd: cost },
});
/** @param {ServerMsg[]} msgs */
const fold = (msgs) => msgs.reduce((s, m) => reduce(s, m), initialState());
/** @param {import("./state.js").State} s */
const turnLines = (s) => s.activity.map((a) => a.detail);

void test("the session cost is the SDK's counter, a turn is its rise", () => {
  const s = fold([resultMsg(0.5), resultMsg(0.75), resultMsg(2)]);
  assert.equal(s.usage.cost, 2);
  assert.deepEqual(turnLines(s), [
    "turn success — $0.500 this session",
    "turn success — $0.250",
    "turn success — $1.250",
  ]);
});

void test("a result seen twice adds nothing", () => {
  assert.equal(fold([resultMsg(0.5), resultMsg(0.5)]).usage.cost, 0.5);
});

void test("a lower counter in the same session: that turn's cost is unknown, and nothing is added", () => {
  const s = fold([resultMsg(71.5), resultMsg(63), resultMsg(63.5)]);
  assert.equal(s.usage.cost, 72, "71.5 and the later rise of 0.5, not the counter of 63");
  assert.deepEqual(turnLines(s).slice(1), ["turn success — cost unknown", "turn success — $0.500"]);
});

void test("another session on the page starts its cost again", () => {
  assert.equal(fold([resultMsg(4), resultMsg(7, "s2")]).usage.cost, 7);
});
