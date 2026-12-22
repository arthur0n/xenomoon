// #151 C5/C8: on a preset question (setup kinds and how-far) only a click on an option label
// records; words typed (`typed: true`, or text that is no option label) go to the task's own
// `ownWords` field, length-checked whole, and the question stays open. GAME_DIR is one temp
// project set before the dynamic imports; each test clears its .xenomoon.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-typed-")));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { MAX_OWN_WORDS, keptOwnWords } = await import("./tasks-store.setup.js");
const { answerTurn } = await import("../../core/session-client-messages.js");
const { HOW_FAR_WHY, SETUP_QUESTIONS, howFarOptions, readWaysOfWorking } =
  await import("../../../lib/ways-of-working.js");
const { asked } = await import("./question-test-support.js");
const { answeredPreset } = await import("../../../lib/question-preset.js");

/** @typedef {import("../../../lib/types.js").Task} Task */

const NOW = "2026-12-09T00:00:00.000Z";
const WANT = /** @type {const} */ ({ preset: "how-far", repo: "acme/app", issue: 7 });

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

/** File a how-far question for #7 with the real options; its id. */
function howFar() {
  const opts = howFarOptions(null).map(({ label, meaning }) => ({ label, meaning }));
  const { list } = store.addQuestion(asked({ question: "How far does #7 go?", options: opts, now: NOW, preset: WANT, why: HOW_FAR_WHY })); // prettier-ignore
  return /** @type {Task} */ (list.at(-1)).id;
}

/** File the `branches` setup question; its id. */
function branches() {
  const q = SETUP_QUESTIONS.branches;
  const opts = q.options.map(({ label, meaning }) => ({ label, meaning }));
  const { list } = store.addQuestion(asked({ question: q.question, options: opts, now: NOW, preset: { preset: "branches" }, why: q.why })); // prettier-ignore
  return /** @type {Task} */ (list.at(-1)).id;
}

/** The label of the how-far option `id`. @param {string} id */
const howFarLabel = (id) => howFarOptions(null).find((o) => o.id === id)?.label ?? "";

/** Answer as the board does. @param {string} id @param {string} answer @param {boolean} [typed] */
function send(id, answer, typed) {
  const op = { op: "update", id, answer, ...(typed === undefined ? {} : { typed }) };
  const res = store.applyTaskOp(op, NOW, { by: "owner" });
  return { res, task: /** @type {Task} */ (store.readTasks().find((t) => t.id === id)) };
}

test("how-far: typed 'merged' records no stop; the click on 'merged' records it", () => {
  const id = howFar();
  const merged = howFarLabel("merged");
  assert.ok(merged, "how-far has a merged option");
  const typed = send(id, merged, true);
  assert.equal(typed.res.error, undefined);
  assert.equal(typed.task.answer, undefined);
  assert.equal(typed.task.status, "pending");
  assert.equal(typed.task.ownWords, merged);
  assert.match(typed.task.note ?? "", /a confirmation is needed.*kind "how-far"/);
  assert.equal(answeredPreset(store.readTasks(), WANT), null, "typed → no stop");
  const click = send(id, merged);
  assert.equal(click.task.answer, merged);
  assert.equal(click.task.status, "done");
  assert.equal(answeredPreset(store.readTasks(), WANT), merged, "click → stop recorded");
});

test("how-far: text that is no option label is kept like typed words, even without the flag", () => {
  const id = howFar();
  const { task } = send(id, "just merge it please");
  assert.equal(task.answer, undefined);
  assert.equal(task.ownWords, "just merge it please");
  assert.equal(answeredPreset(store.readTasks(), WANT), null);
});

test("setup kind: a typed option label is kept, nothing written; the same label clicked records", () => {
  const id = branches();
  const yes = SETUP_QUESTIONS.branches.options.find((o) => o.id === "yes")?.label ?? "";
  const typed = send(id, yes, true);
  assert.equal(typed.task.answer, undefined);
  assert.equal(typed.task.status, "pending");
  assert.equal(typed.task.ownWords, yes);
  assert.equal(readWaysOfWorking(scratch), null);
  const click = send(id, yes, false);
  assert.equal(click.task.answer, yes);
  assert.equal(click.task.status, "done");
  assert.equal(click.task.ownWords, yes, "kept words stay after the click");
});

test("own words at the limit are kept whole, quotes and backslashes included", () => {
  const id = howFar();
  const head = 'say "merged" \\ then stop. ';
  const words = head + "x".repeat(MAX_OWN_WORDS - head.length);
  assert.equal(words.length, MAX_OWN_WORDS);
  const { res, task } = send(id, words, true);
  assert.equal(res.error, undefined);
  assert.equal(task.ownWords, words);
  assert.equal(keptOwnWords(task), words);
});

test("own words over the limit are refused with a message; nothing is stored", () => {
  const id = howFar();
  const before = store.readTasks();
  const { res, task } = send(id, "y".repeat(MAX_OWN_WORDS + 1), true);
  assert.match(res.error ?? "", /1001 characters; at most 1000 are kept.*nothing was stored/);
  assert.equal(task.ownWords, undefined);
  assert.deepEqual(store.readTasks(), before);
});

test("a typed answer never replaces a recorded click", () => {
  const id = howFar();
  const merged = howFarLabel("merged");
  send(id, merged);
  const { task } = send(id, "actually push only", true);
  assert.equal(task.answer, merged);
  assert.equal(task.status, "done");
  assert.equal(task.ownWords, "actually push only");
  assert.equal(answeredPreset(store.readTasks(), WANT), merged);
});

test("a legacy note's words move to ownWords on the next answer and stay", () => {
  const id = branches();
  const legacy = store.readTasks().map((t) => (t.id === id ? { ...t, note: 'Owner\'s words: "one per change". Not recorded.' } : t)); // prettier-ignore
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify(legacy));
  assert.equal(keptOwnWords(store.readTasks().find((t) => t.id === id)), "one per change");
  const yes = SETUP_QUESTIONS.branches.options.find((o) => o.id === "yes")?.label ?? "";
  const { task } = send(id, yes);
  assert.equal(task.answer, yes);
  assert.equal(task.ownWords, "one per change");
  assert.equal(task.note, undefined);
});

test("a question with no preset still takes typed text as its answer", () => {
  const { list } = store.addQuestion(asked({ question: "Free question?", now: NOW }));
  const id = /** @type {Task} */ (list.at(-1)).id;
  const { task } = send(id, "anything I like", true);
  assert.equal(task.answer, "anything I like");
  assert.equal(task.status, "done");
  assert.equal(task.ownWords, undefined);
});

test("answerTurn tells the orchestrator typed words were kept, not recorded", () => {
  const id = howFar();
  const { task } = send(id, "merge then stop", true);
  const block = answerTurn(task).message.content[0];
  const text = typeof block === "object" && "text" in block ? block.text : "";
  assert.match(text, /typed words.*\n\nOwner's words \(not recorded\): "merge then stop"/s);
  assert.match(text, /still open/);
  assert.doesNotMatch(text, /Answer: undefined/);
});
