// Resume shows the same chat (#176, slice 3): a session's timeline is saved in
// <project>/.xenomoon/chat/<id>.json and a resume starts from it: same entries, same order, open
// cards ended, the counter continued, newer transcript turns of main after it; a bad id reads and
// writes nothing; owner-only entries reach neither the log nor the file.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { once } from "node:events";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
const PROJ = mkdtempSync(path.join(os.tmpdir(), "xm-chat-store-"));
process.env.GAME_DIR = PROJ;
const { LOG_DIR } = await import("./config.js");
const { createLogger, makeWaitFor, BOOT } = await import("./connection.js");
const { chatFile, readChat, writeChat, saveChatOf, saveAllChats, scheduleChatSave } = await import("./chat-store.js"); // prettier-ignore
const { createShutdown } = await import("./shutdown.js");
const { createTimeline, ENDED_CARD_NOTE } = await import("../../lib/chat-timeline.js");
const { historyItems } = await import("../../lib/chat-items.js");

after(() => {
  rmSync(PROJ, { recursive: true, force: true });
});

const ID = "3f1c-alpha_app";
/** A clock that moves one ms per read, from `t`. @param {number} t */
const clock = (t) => () => t++;

/** A live timeline with one of each entry the chat keeps: a banner, the owner's turn, main's
 * text, an answered card and an open card. */
function liveTimeline() {
  const tl = createTimeline({ now: clock(1000) });
  tl.stamp({ type: "status", text: "session starting" });
  tl.stamp({ type: "user_ack", cid: "c1", text: "build it" });
  tl.stamp({ type: "event", message: { type: "assistant", message: { content: [{ type: "text", text: "on it" }] } } }); // prettier-ignore
  tl.stamp({ type: "ask", id: 1, boot: "b1" });
  tl.stamp({ type: "reply_result", id: 1, boot: "b1", applied: true, note: "You chose: yes" });
  tl.stamp({ type: "form", id: 2, boot: "b1" });
  return tl;
}

test("resume shows the saved entries in the same order; an open card comes back ended", () => {
  const live = liveTimeline();
  assert.equal(writeChat(ID, live.saved(), PROJ), true);
  const back = createTimeline({ saved: readChat(ID, PROJ) });
  const want = live.entries().map((e) => (e.kind === "card" && !e.note ? { ...e, note: ENDED_CARD_NOTE } : e)); // prettier-ignore
  assert.deepEqual(back.entries(), want);
  assert.equal(back.entries().find((e) => e.id === 1)?.note, "You chose: yes", "an answered card keeps its note"); // prettier-ignore
});

test("the counter continues from the saved one: a new entry never reuses a saved counter", () => {
  const live = liveTimeline();
  writeChat(ID, live.saved(), PROJ);
  const back = createTimeline({ saved: readChat(ID, PROJ), now: clock(9000) });
  const top = Math.max(...live.entries().map((e) => e.seq));
  const next = back.stamp({ type: "status", text: "resumed" }).entries?.[0];
  assert.equal(next?.seq, top + 1);
  assert.deepEqual(back.entries().at(-1), next);
});

test("a newer transcript turn of main is added after the saved entries; a transcript user turn is not the owner's", () => {
  writeChat(ID, liveTimeline().saved(), PROJ);
  const saved = readChat(ID, PROJ);
  assert.ok(saved);
  const back = createTimeline({ saved, now: clock(9000) });
  assert.equal(back.savedAt(), saved.transcriptAt);
  back.seed([
    { role: "user", text: "[pulse] beat" },
    { role: "assistant", text: "done after the save" },
  ]);
  const all = back.entries();
  assert.deepEqual(all.slice(0, -1), createTimeline({ saved }).entries());
  assert.deepEqual(
    { kind: all.at(-1)?.kind, text: all.at(-1)?.text },
    { kind: "agent", text: "done after the save" },
  );
  assert.equal(all.filter((e) => e.kind === "user").length, 1, "only the saved owner turn");
});

test("only the transcript turns written after the saved transcript time are new to a resume", () => {
  const turn = (/** @type {string} */ uuid, /** @type {string} */ timestamp, /** @type {string} */ text) => ({ type: "assistant", uuid, timestamp, message: { content: [{ type: "text", text }] } }); // prettier-ignore
  const file = [turn("a", "2026-12-22T10:00:00.000Z", "old"), turn("b", "2026-12-22T10:05:00.000Z", "new")]; // prettier-ignore
  const since = Date.parse("2026-12-22T10:01:00.000Z");
  assert.deepEqual(historyItems(file, since), [{ role: "assistant", text: "new" }]);
  assert.equal(historyItems(file).length, 2, "no saved chat: the whole transcript");
});

test("a bad id is refused: nothing is read and nothing is written", () => {
  const bad = ["../escape", "a/b", "a\\b", "", "..", ".", "a b", "é", "a\0b", "a.json", 42];
  // a file each bad id could reach, were it joined: it is never read
  mkdirSync(path.join(PROJ, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(PROJ, ".xenomoon", "escape.json"), JSON.stringify(liveTimeline().saved())); // prettier-ignore
  const chatDir = path.join(PROJ, ".xenomoon", "chat");
  rmSync(chatDir, { recursive: true, force: true });
  for (const id of bad) {
    assert.equal(chatFile(id, PROJ), null, String(id));
    assert.equal(readChat(id, PROJ), null, String(id));
    assert.equal(writeChat(id, liveTimeline().saved(), PROJ), false, String(id));
  }
  assert.equal(existsSync(chatDir), false, "no chat folder was made");
  assert.deepEqual(readdirSync(path.join(PROJ, ".xenomoon")), ["escape.json"]);
  assert.equal(chatFile(ID, PROJ), path.join(chatDir, `${ID}.json`));
});

test("a linked chat folder or chat file: nothing is read, nothing is written outside", () => {
  const proj = mkdtempSync(path.join(os.tmpdir(), "xm-chat-link-"));
  const away = path.join(proj, "away");
  mkdirSync(away);
  mkdirSync(path.join(proj, ".xenomoon"));
  const chat = liveTimeline().saved();
  // the folder is a link
  writeFileSync(path.join(away, `${ID}.json`), JSON.stringify(chat));
  symlinkSync(away, path.join(proj, ".xenomoon", "chat"));
  assert.equal(readChat(ID, proj), null, "a linked folder is not read");
  assert.equal(writeChat("fresh", chat, proj), false, "nor written");
  assert.deepEqual(readdirSync(away), [`${ID}.json`]);
  // the folder is real, the file is a link
  unlinkSync(path.join(proj, ".xenomoon", "chat"));
  mkdirSync(path.join(proj, ".xenomoon", "chat"));
  const outside = path.join(away, "target.json");
  writeFileSync(outside, JSON.stringify(chat));
  symlinkSync(outside, path.join(proj, ".xenomoon", "chat", `${ID}.json`));
  assert.equal(readChat(ID, proj), null, "a linked file is not read");
  assert.equal(writeChat(ID, { ...chat, seq: 999 }, proj), false, "nor written through");
  assert.equal(
    readFileSync(outside, "utf8"),
    JSON.stringify(chat),
    "the outside file is unchanged",
  );
  // `.xenomoon` itself a link
  const proj2 = mkdtempSync(path.join(os.tmpdir(), "xm-chat-link2-"));
  symlinkSync(proj, path.join(proj2, ".xenomoon"));
  assert.equal(writeChat("fresh", chat, proj2), false);
  assert.equal(existsSync(path.join(proj, "chat")), false, "no folder made outside");
  rmSync(proj, { recursive: true, force: true });
  rmSync(proj2, { recursive: true, force: true });
});

test("an open board question older than 50 entries keeps its at and seq across a save and restore", () => {
  const live = createTimeline({ now: clock(1000) });
  const question = { id: "q1", kind: "question", title: "Go?", status: "pending", created: "1970-01-01T00:00:00.500Z", preset: "develop" }; // prettier-ignore
  const [board] = live.stamp({ type: "tasks", tasks: [question] }).entries ?? [];
  for (let i = 0; i < 60; i++) live.stamp({ type: "status", text: `line ${i}` });
  assert.equal(writeChat(ID, live.saved(), PROJ), true);
  const back = createTimeline({ saved: readChat(ID, PROJ), now: clock(9000) });
  const [again] = back.stamp({ type: "tasks", tasks: [question] }).entries ?? [];
  assert.deepEqual({ at: again?.at, seq: again?.seq }, { at: board?.at, seq: board?.seq });
  assert.equal(board?.at, 500);
});

test("saves are coalesced per session, skipped when nothing changed, and flushed at once", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "xm-chat-save-"));
  /** @type {(() => void)[]} */
  const fired = [];
  const timer = { set: (/** @type {() => void} */ fn) => fired.push(fn), clear: () => fired.splice(0) }; // prettier-ignore
  const holder = { id: "s-1", chat: liveTimeline() };
  const file = path.join(dir, ".xenomoon", "chat", "s-1.json");
  const inode = () => (existsSync(file) ? statSync(file).ino : 0);
  for (let i = 0; i < 5; i++) scheduleChatSave(holder, { dir, timer });
  assert.equal(fired.length, 1, "one timer for five asks");
  assert.equal(inode(), 0, "nothing written before the timer");
  fired.shift()?.();
  const first = inode();
  assert.ok(first, "the timer wrote it");
  scheduleChatSave(holder, { dir, timer });
  fired.shift()?.();
  assert.equal(inode(), first, "the same content is not written again");
  holder.chat.stamp({ type: "status", text: "new line" });
  scheduleChatSave(holder, { dir, timer });
  saveChatOf(holder, dir); // the flush (the id, the session's end)
  assert.equal(fired.length, 0, "the flush cancels the pending save");
  assert.notEqual(inode(), first, "and writes at once");
  assert.match(readFileSync(file, "utf8"), /new line/);
  rmSync(dir, { recursive: true, force: true });
});

test("a session resumed in the same server run numbers its new cards after the saved ones: a new card is open and answerable", () => {
  const live = createTimeline({ now: clock(1000) });
  live.stamp({ type: "ask", id: 1, boot: BOOT });
  live.stamp({ type: "reply_result", id: 1, boot: BOOT, applied: true, note: "You chose: yes" });
  const back = createTimeline({ saved: live.saved(), now: clock(9000) });
  /** @type {import("../../lib/types.js").ChatEntry[]} */
  const made = [];
  const holder = { pending: new Map(), activitySeq: 0 };
  const waitFor = makeWaitFor((o) => void made.push(...(back.stamp(o).entries ?? [])), holder, back.lastCardId(BOOT)); // prettier-ignore
  void waitFor("ask", { questions: [] });
  const [card] = made;
  assert.notEqual(card?.id, 1, "not the saved card's key");
  assert.equal(card?.note, undefined, "no inherited note");
  assert.deepEqual([...holder.pending.keys()], [card?.id], "the server waits on it");
  assert.equal(back.entries().filter((e) => e.kind === "card").length, 2);
});

test("a save still waiting on its timer is written by the shutdown step, without the timer firing", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "xm-chat-stop-"));
  /** @type {(() => void)[]} */
  const fired = [];
  const timer = { set: (/** @type {() => void} */ fn) => fired.push(fn), clear: () => fired.splice(0) }; // prettier-ignore
  const holder = { id: "s-stop", chat: liveTimeline() };
  scheduleChatSave(holder, { dir, timer });
  const sd = createShutdown({ proc: { once: () => {} }, exit: () => {} });
  sd.registerShutdownStep("chat-saves", () => {
    saveAllChats([holder], dir);
  });
  await sd.runShutdown();
  assert.equal(fired.length, 0, "the timer never fired");
  assert.equal(readChat("s-stop", dir)?.entries.length, holder.chat.entries().length);
  rmSync(dir, { recursive: true, force: true });
});

test("owner-only entries are in neither the log nor the saved file", async (t) => {
  t.mock.method(console, "log", () => {});
  mkdirSync(LOG_DIR, { recursive: true });
  const logger = createLogger(
    { socket: null, buffer: [] },
    { onEntries: () => writeChat("owner-check", logger.timeline.saved(), PROJ) },
  );
  logger.send({ type: "status", text: "secret owner note", ownerRule: true });
  logger.send({ type: "status", text: "plain line" });
  assert.equal(logger.timeline.entries().filter((e) => e.owner).length, 1, "the page still gets it"); // prettier-ignore
  await once(logger.end(), "finish");
  const file = readFileSync(path.join(PROJ, ".xenomoon", "chat", "owner-check.json"), "utf8");
  assert.match(file, /plain line/);
  assert.doesNotMatch(file, /secret owner note|"owner"/);
  const log = readdirSync(LOG_DIR).map((f) => readFileSync(path.join(LOG_DIR, f), "utf8")).join(""); // prettier-ignore
  assert.match(log, /plain line/);
  assert.doesNotMatch(log, /secret owner note/);
});
