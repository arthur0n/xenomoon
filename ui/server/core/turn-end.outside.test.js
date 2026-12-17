// #191: in a project built outside the hub, an issue at Build waits quietly at the turn end: no
// mid-work nudge and no text-wait send-back or waiting line. Hub-built projects and other steps
// keep today's handling. Through the real hook (makeTurnEnd) with a synchronous timer.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { TEXT_WAIT_SENTENCE } = await import("./turn-end.text-wait.js");
const { makeTurnEnd, countPushes, nudgeText } = await import("./turn-end.js");
const { installFeatures } = await import("../start/install-features.js");

installFeatures();

/** @typedef {import("../../lib/types.js").Task} Task */

/** An open flow task of issue `n` at `at`. @param {string} n @param {string} at @returns {Task} */
const flowAt = (n, at) => ({
  id: `f${n}`,
  title: `#${n} · ${at}`,
  owner: "agent",
  status: "in_progress",
  kind: "flow",
  flow: { issue: n, at, triage: 0, fix: 0 },
  created: "",
});

/** The real hook over `board`; `end(text)` runs one clean main turn end.
 * @param {Task[]} board @param {boolean} outside */
function hook(board, outside) {
  /** @type {string[]} */
  const sent = [];
  const inbox = countPushes({
    push: (/** @type {import("./stream.js").SDKUserMessage} */ m) => {
      const content = /** @type {{ text: string }[]} */ (m.message.content);
      sent.push(content[0]?.text ?? "");
    },
  });
  const textWait = { sent: false, line: "" };
  const onTurnEnd = makeTurnEnd({
    readTasks: () => board,
    pending: { size: 0 },
    runningAgents: () => 0,
    inbox,
    busy: { value: false },
    abort: new AbortController(),
    later: (fn) => {
      fn();
    },
    textWait,
    buildOutside: () => outside,
  });
  /** @param {string} text */
  const end = (text) => {
    onTurnEnd(/** @type {any} */ ({ type: "result", subtype: "success", is_error: false, result: text })); // prettier-ignore
  };
  return { sent, end, textWait };
}

const DONE = "REPORT — nothing needed from you.";

test("outside project: an issue at Build gets no mid-work nudge", () => {
  const { sent, end } = hook([flowAt("191", "build")], true);
  end(DONE);
  assert.deepEqual(sent, []);
});

test("hub-built project: an issue at Build is still nudged", () => {
  const { sent, end } = hook([flowAt("191", "build")], false);
  end(DONE);
  assert.deepEqual(sent, [nudgeText("191")]);
});

test("outside project: an issue at another step is still nudged", () => {
  const { sent, end } = hook([flowAt("191", "plan")], true);
  end(DONE);
  assert.deepEqual(sent, [nudgeText("191")]);
});

test("outside project: a BLOCKED or waits-on-you line at Build sends nothing and marks no wait", () => {
  for (const text of [
    "BLOCKED — #191 waits for its commit",
    "REPORT — one thing waits on you: #191",
  ]) {
    const { sent, end, textWait } = hook([flowAt("191", "build")], true);
    end(text);
    end(text);
    assert.deepEqual(sent, [], text);
    assert.equal(textWait.line, "", text);
  }
});

test("text wait unchanged elsewhere: hub-built Build, and an outside line about another issue", () => {
  const hub = hook([flowAt("191", "build")], false);
  hub.end("BLOCKED — no token");
  hub.end("BLOCKED — no token");
  assert.deepEqual(hub.sent, [nudgeText("191"), TEXT_WAIT_SENTENCE]);
  const other = hook([flowAt("191", "build"), flowAt("7", "waiting-owner")], true);
  other.end("BLOCKED — #7 needs a token");
  other.end("BLOCKED — #7 needs a token");
  assert.deepEqual(other.sent, [TEXT_WAIT_SENTENCE]);
  assert.equal(other.textWait.line, "BLOCKED — #7 needs a token");
});

test("outside project: a line naming the Build issue and another issue keeps the text wait", () => {
  const line = "BLOCKED — #191 is building; #7 waits on you for Design approval.";
  const mixed = hook([flowAt("191", "build"), flowAt("7", "waiting-owner")], true);
  mixed.end(line);
  mixed.end(line);
  assert.deepEqual(mixed.sent, [TEXT_WAIT_SENTENCE]);
  assert.equal(mixed.textWait.line, line);
});

test("outside project: another issue named as 'issue N' or by its URL keeps the text wait", () => {
  for (const line of [
    "BLOCKED — #191 awaits its commit; issue 7 waits on you for a token.",
    "BLOCKED — #191 awaits its commit; Issue #7 waits on you for a token.",
    "BLOCKED — #191 awaits its commit; see https://github.com/o/r/issues/7 for a token.",
  ]) {
    const mixed = hook([flowAt("191", "build"), flowAt("7", "waiting-owner")], true);
    mixed.end(line);
    mixed.end(line);
    assert.deepEqual(mixed.sent, [TEXT_WAIT_SENTENCE], line);
    assert.equal(mixed.textWait.line, line, line);
  }
  const quiet = hook([flowAt("191", "build"), flowAt("7", "waiting-owner")], true);
  quiet.end("BLOCKED — issue 191 awaits its commit (https://github.com/o/r/issues/191).");
  assert.deepEqual(quiet.sent, []);
});
