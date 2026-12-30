// recentSessions: a row's time is its newest chat message, not the file time (#311).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { deleteSession, recentSessions, sessionEntries } from "./transcripts.js";

/** @param {number} day @param {number} [hour] local time on that day of January 2026 */
const at = (day, hour = 9) => new Date(2026, 0, day, hour, 0);

/** @param {"user" | "assistant"} type @param {string} text @param {Date} when */
const msg = (type, text, when) =>
  JSON.stringify({ type, timestamp: when.toISOString(), message: { content: text } });

/** A session file whose last line is a CLI state line (no chat), with the given file time.
 * @param {string} dir @param {string} id @param {string[]} lines @param {Date} fileTime */
function session(dir, id, lines, fileTime) {
  const file = path.join(dir, `${id}.jsonl`);
  writeFileSync(file, [...lines, JSON.stringify({ type: "last-prompt" })].join("\n") + "\n");
  utimesSync(file, fileTime, fileTime);
}

test("a touched old chat keeps the time of its last message", () => {
  const dir = testTempDir("recent-");
  session(dir, "old", [msg("user", "hello", at(2)), msg("assistant", "hi", at(2, 10))], at(20));
  assert.deepEqual(recentSessions(dir), [
    { id: "old", title: "", when: "2026-01-02T10:00", naming: false },
  ]);
});

test("the title is the saved name only, never a message of the chat (#313)", () => {
  const dir = testTempDir("recent-");
  session(dir, "a", [msg("user", "[System] hub start text", at(2))], at(3));
  session(dir, "b", [msg("user", "fix the login", at(4))], at(5));
  const names = {
    saved: () => ({ a: { name: "Login page work", at: at(2).getTime() } }),
    naming: (/** @type {string} */ id) => id === "b",
  };
  assert.deepEqual(
    recentSessions(dir, names).map((r) => [r.id, r.title, r.naming]),
    [
      ["b", "", true],
      ["a", "Login page work", false],
    ],
  );
});

test("an interruption notice does not move the time", () => {
  const dir = testTempDir("recent-");
  session(
    dir,
    "old",
    [msg("user", "hello", at(2)), msg("user", "[Request interrupted by user]", at(5))],
    at(20),
  );
  assert.equal(recentSessions(dir)[0]?.when, "2026-01-02T09:00");
});

test("a later image-only owner message moves the time", () => {
  const dir = testTempDir("recent-");
  const image = JSON.stringify({
    type: "user",
    timestamp: at(4).toISOString(),
    message: { content: [{ type: "image", source: { type: "base64", data: "x" } }] },
  });
  session(dir, "old", [msg("user", "hello", at(2)), image], at(20));
  assert.equal(recentSessions(dir)[0]?.when, "2026-01-04T09:00");
});

/** @param {Array<object>} content @param {Date} when */
const blocks = (content, when) =>
  JSON.stringify({ type: "user", timestamp: when.toISOString(), message: { content } });

test("a later document-only owner message moves the time", () => {
  const dir = testTempDir("recent-");
  const doc = blocks([{ type: "document", source: { type: "text", data: "x" } }], at(4));
  session(dir, "old", [msg("user", "hello", at(2)), doc], at(20));
  assert.equal(recentSessions(dir)[0]?.when, "2026-01-04T09:00");
});

test("a command-output wrapper with an image does not move the time", () => {
  const dir = testTempDir("recent-");
  const wrapped = blocks(
    [
      { type: "text", text: "<local-command-stdout>ok</local-command-stdout>" },
      { type: "image", source: { type: "base64", data: "x" } },
    ],
    at(4),
  );
  session(dir, "old", [msg("user", "hello", at(2)), wrapped], at(20));
  assert.equal(recentSessions(dir)[0]?.when, "2026-01-02T09:00");
});

test("a meta, sub-agent or non-message attachment does not move the time", () => {
  const dir = testTempDir("recent-");
  const content = [{ type: "image", source: { type: "base64", data: "x" } }];
  /** @param {object} extra @param {Date} when */
  const entry = (extra, when) =>
    JSON.stringify({ type: "user", timestamp: when.toISOString(), message: { content }, ...extra });
  session(
    dir,
    "old",
    [
      msg("user", "hello", at(2)),
      entry({ isMeta: true }, at(4)),
      entry({ isSidechain: true }, at(5)),
      entry({ type: "system" }, at(6)),
    ],
    at(20),
  );
  assert.equal(recentSessions(dir)[0]?.when, "2026-01-02T09:00");
});

test("a newer chat goes first past 16 touched old chats", () => {
  const dir = testTempDir("recent-");
  for (let i = 0; i < 16; i++) session(dir, `old-${i}`, [msg("user", "old", at(2))], at(20));
  session(dir, "new", [msg("user", "new", at(10))], at(3));
  const rows = recentSessions(dir);
  assert.equal(rows.length, 15);
  assert.equal(rows[0]?.id, "new");
});

test("untitled sessions take no place in the 15", () => {
  const dir = testTempDir("recent-");
  for (let i = 0; i < 5; i++) session(dir, `untitled-${i}`, [], at(25));
  for (let i = 0; i < 15; i++) session(dir, `chat-${i}`, [msg("user", "x", at(2))], at(3));
  const rows = recentSessions(dir);
  assert.equal(rows.length, 15);
  assert.ok(rows.every((r) => r.id.startsWith("chat-")));
});

/** Two chat folders in a temp root: the custom one and the ordinary one (#339). */
function twoFolders() {
  const root = testTempDir("recent-two-");
  const custom = path.join(root, "my-name");
  const plain = path.join(root, "-alpha-app");
  mkdirSync(custom);
  mkdirSync(plain);
  return { custom, plain };
}

test("both chat folders: the list holds the chats of both, newest first (#339)", () => {
  const { custom, plain } = twoFolders();
  session(plain, "old", [msg("user", "old", at(2))], at(3));
  session(custom, "new", [msg("user", "new", at(4))], at(5));
  assert.deepEqual(
    recentSessions([custom, plain]).map((r) => r.id),
    ["new", "old"],
  );
});

test("delete removes the chat from the folder it is in; history reads it there (#339)", () => {
  const { custom, plain } = twoFolders();
  session(plain, "old", [msg("user", "old", at(2))], at(3));
  assert.equal(sessionEntries("old", [custom, plain]).length, 2);
  assert.equal(deleteSession("old", [custom, plain]), true);
  assert.equal(existsSync(path.join(plain, "old.jsonl")), false);
  assert.equal(deleteSession("old", [custom, plain]), false);
});

test("an unreadable chat folder lists as empty; the other still lists (#339)", () => {
  const { custom, plain } = twoFolders();
  session(plain, "old", [msg("user", "old", at(2))], at(3));
  session(custom, "new", [msg("user", "new", at(4))], at(5));
  chmodSync(custom, 0o000);
  try {
    assert.deepEqual(
      recentSessions([custom, plain]).map((r) => r.id),
      ["old"],
    );
    assert.deepEqual(recentSessions(custom), []);
  } finally {
    chmodSync(custom, 0o755);
  }
});

test("an unreadable session file is skipped, the rest are listed", () => {
  const dir = testTempDir("recent-");
  mkdirSync(path.join(dir, "broken.jsonl"));
  session(dir, "ok", [msg("user", "fine", at(2))], at(3));
  assert.deepEqual(
    recentSessions(dir).map((r) => r.id),
    ["ok"],
  );
});
