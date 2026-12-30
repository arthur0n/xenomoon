// #313: a session row is named by a small call over its newest messages, never by a hub text; newer
// messages rename it; a failed or timed-out call keeps the old name and frees its place; the text is
// cut; a saved name is announced; newest first, 3 at once, never twice; the idle run. The naming
// call is a fake (no Claude CLI), the deadline a fake timer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import {
  cleanName,
  isHubText,
  makeSessionNames,
  namingText,
  readNames,
  startIdleNaming,
} from "./session-names.js";

/** @param {number} hour */
const at = (hour) => new Date(2026, 0, 2, hour, 0);

/** @param {"user" | "assistant"} type @param {string} text @param {number} hour */
const line = (type, text, hour) =>
  JSON.stringify({ type, timestamp: at(hour).toISOString(), message: { content: text } }) + "\n";

/** A project with a transcript folder and a names file. */
function project() {
  const root = testTempDir("names-");
  return { dir: root, file: path.join(root, ".xenomoon", "session-names.json") };
}

/** A fake namer whose calls wait until the test settles them. */
function heldNamer() {
  /** @type {{ text: string, signal: AbortSignal, answer: (s: string | null) => void, fail: () => void }[]} */
  const calls = [];
  /** @type {import("./session-names.js").Namer} */
  const name = (text, signal) =>
    new Promise((resolve, reject) => {
      calls.push({
        text,
        signal,
        answer: resolve,
        fail: () => {
          reject(new Error("down"));
        },
      });
    });
  return { name, calls };
}

/** A fake timer: the test fires it. */
function fakeTimer() {
  /** @type {Array<{ fn: () => void, ms: number, done: boolean }>} */
  const timers = [];
  return {
    timers,
    later: (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
      const t = { fn, ms, done: false };
      timers.push(t);
      return t;
    },
    cancel: (/** @type {unknown} */ h) => {
      /** @type {{ done: boolean }} */ (h).done = true;
    },
  };
}

const tick = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

/** @param {{ dir: string | string[], file: string }} p @param {import("./session-names.js").Namer} name
 * @param {() => boolean} [paused] */
function namer(p, name, paused = () => false, timer = fakeTimer()) {
  /** @type {object[]} */
  const sent = [];
  const names = makeSessionNames({ ...p, name, paused, broadcast: (m) => sent.push(m), later: timer.later, cancel: timer.cancel }); // prettier-ignore
  return { names, sent, timer };
}

/** Write the names file as the namer keeps it. @param {string} file @param {object} names */
function seed(file, names) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(names));
}

void test("a hub message never names a row", async () => {
  const p = project();
  writeFileSync(path.join(p.dir, "a.jsonl"), line("user", "[System] The turn ended while issue #3 is mid-work", 9) + line("user", "fix the login form", 10)); // prettier-ignore
  writeFileSync(path.join(p.dir, "b.jsonl"), line("user", "[Continue] The owner's pause is over.", 9)); // prettier-ignore
  const h = heldNamer();
  const { names } = namer(p, h.name);
  names.start();
  await tick();
  assert.equal(h.calls.length, 1, "a session with only hub text gets no call");
  assert.equal(h.calls[0]?.text, "Owner: fix the login form");
  assert.ok(isHubText("[pulse · beat 2] changed since last beat:"));
  assert.ok(!isHubText("fix [this] now"));
  h.calls[0]?.answer("Login form fix");
  await names.settled();
  const saved = readNames(p.file);
  assert.equal(saved.a?.name, "Login form fix");
  assert.equal(saved.b?.name, "", "only hub text: no name");
});

void test("newer messages rename; the saved name reaches open pages", async () => {
  const p = project();
  const file = path.join(p.dir, "s.jsonl");
  writeFileSync(file, line("user", "set up the build", 9));
  const h = heldNamer();
  const { names, sent } = namer(p, h.name);
  names.start();
  await tick();
  h.calls[0]?.answer('"Build setup."');
  await names.settled();
  const t9 = at(9).getTime();
  assert.deepEqual(readNames(p.file), { s: { name: "Build setup", at: t9, tried: t9 } });
  assert.deepEqual(sent, [{ type: "session_names" }]);
  assert.equal(names.start(), 0, "no newer message: not named again");
  appendFileSync(file, line("user", "now write the release notes", 11));
  assert.equal(names.start(), 1);
  await tick();
  assert.match(h.calls[1]?.text ?? "", /release notes/);
  h.calls[1]?.answer("Release notes");
  await names.settled();
  const t11 = at(11).getTime();
  assert.deepEqual(readNames(p.file).s, { name: "Release notes", at: t11, tried: t11 });
});

void test("a failed or a 60 s call keeps the old name and frees its place", async () => {
  const p = project();
  for (let i = 0; i < 4; i += 1) writeFileSync(path.join(p.dir, `s${i}.jsonl`), line("user", `work ${i}`, 9 + i)); // prettier-ignore
  seed(p.file, {
    s3: { name: "Old three", at: 1, tried: 1 },
    s2: { name: "Old two", at: 2, tried: 2 },
  });
  const h = heldNamer();
  const { names, timer } = namer(p, h.name);
  names.start();
  await tick();
  assert.deepEqual(h.calls.map((c) => c.text), ["Owner: work 3", "Owner: work 2", "Owner: work 1"]); // prettier-ignore
  assert.ok(names.view.naming("s0"), "the fourth waits");
  h.calls[0]?.fail(); // s3 fails
  const t = timer.timers[1]; // s2's deadline
  assert.equal(t?.ms, 60_000);
  t?.fn(); // s2 times out
  await tick();
  assert.equal(h.calls[1]?.signal.aborted, true);
  assert.equal(names.view.naming("s2"), false, "the timed-out call freed its place");
  assert.equal(h.calls.length, 4, "the freed places take the next one");
  assert.equal(h.calls[3]?.text, "Owner: work 0");
  h.calls[2]?.answer("Work one");
  h.calls[3]?.answer("Work zero");
  await names.settled();
  const saved = readNames(p.file);
  assert.deepEqual(saved.s3, { name: "Old three", at: 1, tried: at(12).getTime() });
  assert.deepEqual(saved.s2, { name: "Old two", at: 2, tried: at(11).getTime() });
  assert.equal(saved.s1?.name, "Work one");
  assert.equal(saved.s0?.name, "Work zero");
  assert.equal(names.view.naming("s3"), false);
});

void test("a failed attempt is not tried again until a newer message comes", async () => {
  const p = project();
  const file = path.join(p.dir, "s.jsonl");
  writeFileSync(file, line("user", "x", 9));
  const h = heldNamer();
  const { names } = namer(p, h.name);
  names.start();
  await tick();
  h.calls[0]?.fail();
  await names.settled();
  assert.equal(names.start(), 0, "the same messages: no second call");
  appendFileSync(file, line("user", "y", 10));
  assert.equal(names.start(), 1, "a newer message: tried again");
});

void test("while paused nothing is queued and no queued call starts", async () => {
  const p = project();
  for (let i = 0; i < 4; i += 1) writeFileSync(path.join(p.dir, `s${i}.jsonl`), line("user", `w${i}`, 9 + i)); // prettier-ignore
  let paused = true;
  const h = heldNamer();
  const { names } = namer(p, h.name, () => paused);
  assert.equal(names.start(), 0);
  await tick();
  assert.equal(h.calls.length, 0);
  paused = false;
  assert.equal(names.start(), 4);
  await tick();
  assert.equal(h.calls.length, 3, "the fourth waits");
  paused = true;
  h.calls[0]?.answer("A");
  await tick();
  assert.equal(h.calls.length, 3, "paused: the waiting one does not start");
  assert.equal(names.view.naming("s0"), false);
  h.calls[1]?.answer("B");
  h.calls[2]?.answer("C");
  await names.settled();
});

void test("deleting a session removes its saved name in the same action", () => {
  const p = project();
  writeFileSync(path.join(p.dir, "gone.jsonl"), line("user", "a", 9));
  writeFileSync(path.join(p.dir, "kept.jsonl"), line("user", "b", 10));
  seed(p.file, { gone: { name: "G", at: 1, tried: 1 }, kept: { name: "K", at: 1, tried: 1 } });
  const { names } = namer(p, heldNamer().name);
  assert.equal(names.deleteSession("gone"), true);
  assert.equal(existsSync(path.join(p.dir, "gone.jsonl")), false);
  assert.deepEqual(Object.keys(readNames(p.file)), ["kept"]);
  assert.equal(names.deleteSession("gone"), false, "already gone");
  assert.equal(names.deleteSession("../x"), false);
});

void test("a names file that cannot be written never fails the delete; a retry still drops the name", () => {
  const p = project();
  writeFileSync(path.join(p.dir, "gone.jsonl"), line("user", "a", 9));
  seed(p.file, { gone: { name: "G", at: 1, tried: 1 } });
  const { names } = namer(p, heldNamer().name);
  const warn = console.warn;
  console.warn = () => {};
  chmodSync(p.file, 0o444);
  try {
    assert.equal(names.deleteSession("gone"), true, "the transcript went: answered as today");
  } finally {
    chmodSync(p.file, 0o644);
    console.warn = warn;
  }
  assert.equal(readNames(p.file).gone?.name, "G", "the write failed: the name is still there");
  assert.equal(names.deleteSession("gone"), false, "the transcript is already gone");
  assert.deepEqual(readNames(p.file), {}, "but its name is dropped");
});

void test("a message that came while the session waited is covered by its name: not named again", async () => {
  const p = project();
  for (let i = 0; i < 4; i += 1) writeFileSync(path.join(p.dir, `s${i}.jsonl`), line("user", `w${i}`, 9 + i)); // prettier-ignore
  const h = heldNamer();
  const { names } = namer(p, h.name);
  names.start();
  await tick();
  assert.equal(h.calls.length, 3, "s0 waits");
  appendFileSync(path.join(p.dir, "s0.jsonl"), line("user", "the newer subject", 20));
  h.calls[0]?.answer("A");
  await tick();
  assert.match(h.calls[3]?.text ?? "", /the newer subject/);
  h.calls[1]?.answer("B");
  h.calls[2]?.answer("C");
  h.calls[3]?.answer("D");
  await names.settled();
  assert.equal(readNames(p.file).s0?.at, at(20).getTime());
  assert.equal(names.start(), 0, "the same conversation is not named again");
});

void test("every attempt that ends without a name is announced once", async () => {
  const p = project();
  writeFileSync(path.join(p.dir, "hub.jsonl"), line("user", "[System] only the hub", 12));
  writeFileSync(path.join(p.dir, "empty.jsonl"), line("user", "x", 11));
  writeFileSync(path.join(p.dir, "slow.jsonl"), line("user", "y", 10));
  writeFileSync(path.join(p.dir, "down.jsonl"), line("user", "z", 9));
  const h = heldNamer();
  const { names, sent, timer } = namer(p, h.name);
  names.start();
  await tick();
  assert.deepEqual(sent, [{ type: "session_names" }], "no usable text: announced");
  h.calls[0]?.answer(""); // empty
  timer.timers[1]?.fn(); // slow: timed out
  await tick();
  h.calls[2]?.fail(); // down: rejected
  await names.settled();
  assert.equal(sent.length, 4);
  assert.ok(sent.every((m) => JSON.stringify(m) === '{"type":"session_names"}'));
});

void test("never one twice: a start while naming adds nothing", async () => {
  const p = project();
  writeFileSync(path.join(p.dir, "s.jsonl"), line("user", "x", 9));
  const h = heldNamer();
  const { names } = namer(p, h.name);
  assert.equal(names.start(), 1);
  assert.equal(names.start(), 0);
  await tick();
  assert.equal(h.calls.length, 1);
  h.calls[0]?.answer(null);
  await names.settled();
  assert.equal(readNames(p.file).s?.name, "", "no answer: no name");
});

void test("long text is cut: 1,000 characters a message, 16,000 in all, the newest kept", () => {
  const entries = Array.from({ length: 30 }, (_, i) => ({
    type: i % 2 ? "assistant" : "user",
    timestamp: new Date(2026, 0, 2, 1, i).toISOString(),
    message: { content: `${String(i).padStart(2, "0")}${"y".repeat(3000)}` },
  }));
  const text = namingText(entries);
  const parts = text.split("\n\n");
  assert.ok(text.length <= 16_000 + parts.length * 2, String(text.length));
  assert.ok(parts.every((x) => x.length <= 1000 + "Owner: ".length));
  assert.match(parts.at(-1) ?? "", /^Agent: 29/);
  assert.ok(!text.includes("Owner: 00"), "the oldest are dropped");
});

void test("a deleted session's name is dropped at the next save", async () => {
  const p = project();
  writeFileSync(path.join(p.dir, "gone.jsonl"), line("user", "a", 9));
  writeFileSync(path.join(p.dir, "kept.jsonl"), line("user", "b", 10));
  const h = heldNamer();
  const { names } = namer(p, h.name);
  names.start();
  await tick();
  h.calls[0]?.answer("B");
  h.calls[1]?.answer("A");
  await names.settled();
  rmSync(path.join(p.dir, "gone.jsonl"));
  appendFileSync(path.join(p.dir, "kept.jsonl"), line("user", "c", 11));
  names.start();
  await tick();
  h.calls[2]?.answer("C");
  await names.settled();
  assert.deepEqual(Object.keys(readNames(p.file)), ["kept"]);
  assert.ok(existsSync(p.file));
});

void test("a chat folder that cannot be read: every other name is kept at a save (#339)", () => {
  const root = testTempDir("names-two-");
  const shut = path.join(root, "my-name");
  const open = path.join(root, "-alpha-app");
  mkdirSync(shut);
  mkdirSync(open);
  writeFileSync(path.join(shut, "a.jsonl"), line("user", "a", 9));
  writeFileSync(path.join(open, "b.jsonl"), line("user", "b", 10));
  const file = path.join(root, ".xenomoon", "session-names.json");
  seed(file, { a: { name: "A", at: 1, tried: 1 }, b: { name: "B", at: 1, tried: 1 } });
  const { names } = namer({ dir: [shut, open], file }, heldNamer().name);
  chmodSync(shut, 0o000);
  try {
    assert.equal(names.deleteSession("b"), true);
  } finally {
    chmodSync(shut, 0o755);
  }
  assert.deepEqual(
    Object.keys(readNames(file)),
    ["a"],
    "a's folder was unreadable: its name stays",
  );
});

void test("cleanName keeps one plain line", () => {
  assert.equal(cleanName('## "Fix the login."\nmore'), "Fix the login");
  assert.equal(cleanName("   \n"), "");
});

void test("the idle run: 5 min after the work stopped, work cancels it", () => {
  /** @type {() => void} */
  let changed = () => {};
  let running = 1;
  let starts = 0;
  const timer = fakeTimer();
  startIdleNaming({
    subscribe: (fn) => ((changed = fn), () => {}),
    running: () => running,
    start: () => (starts += 1),
    later: timer.later,
    cancel: timer.cancel,
  });
  changed(); // work
  running = 0;
  changed(); // idle: armed
  assert.equal(timer.timers[0]?.ms, 300_000);
  running = 1;
  changed(); // work again: cancelled
  assert.equal(timer.timers[0]?.done, true);
  running = 0;
  changed();
  timer.timers[1]?.fn();
  assert.equal(starts, 1);
});
