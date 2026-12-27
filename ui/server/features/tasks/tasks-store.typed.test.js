// #151 C5/C8, #288: on a preset question (setup kinds and how-far) only a click on an option label
// records; words typed (`typed: true`, or text that is no option label) are Other: the question
// closes with `other`, no `answer`, nothing recorded, length-checked whole. A free question's typed
// words are Other too. GAME_DIR is one temp project set before the dynamic imports; each test
// clears its .xenomoon.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";

const scratch = realpathSync(testTempDir("xeno-typed-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { MAX_OTHER_WORDS } = await import("./tasks-store.other.js");
const { keptOwnWords } = await import("./tasks-store.setup.js");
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

test("how-far: typed 'merged' is Other: closed, no stop recorded; the click on a re-ask records it", () => {
  const id = howFar();
  const merged = howFarLabel("merged");
  assert.ok(merged, "how-far has a merged option");
  const typed = send(id, merged, true);
  assert.equal(typed.res.error, undefined);
  assert.equal(typed.task.answer, undefined);
  assert.equal(typed.task.status, "done");
  assert.equal(typed.task.other, merged);
  assert.match(typed.task.note ?? "", /^Other: nothing was recorded or saved.*kind "how-far"/);
  assert.equal(answeredPreset(store.readTasks(), WANT), null, "Other → no stop");
  const click = send(howFar(), merged);
  assert.equal(click.task.answer, merged);
  assert.equal(click.task.status, "done");
  assert.equal(answeredPreset(store.readTasks(), WANT), merged, "click → stop recorded");
});

test("how-far: text that is no option label is Other, even without the flag", () => {
  const id = howFar();
  const { task } = send(id, "just merge it please");
  assert.equal(task.answer, undefined);
  assert.equal(task.other, "just merge it please");
  assert.equal(answeredPreset(store.readTasks(), WANT), null);
});

test("setup kind: a typed option label is Other, nothing written", () => {
  const id = branches();
  const yes = SETUP_QUESTIONS.branches.options.find((o) => o.id === "yes")?.label ?? "";
  const typed = send(id, yes, true);
  assert.equal(typed.task.answer, undefined);
  assert.equal(typed.task.status, "done");
  assert.equal(typed.task.other, yes);
  assert.equal(readWaysOfWorking(scratch), null);
});

test("a setup card closed by Other refuses a later click (a stale tab): nothing saved, no answer", () => {
  /** @type {[string, () => string, string][]} kind, file the card (its id), a button's label */
  const kinds = Object.entries(SETUP_QUESTIONS).map(([kind, q]) => [
    kind,
    () => {
      const opts = q.options.map(({ label, meaning }) => ({ label, meaning }));
      const preset = /** @type {Parameters<typeof asked>[0]["preset"]} */ (/** @type {unknown} */ ({ preset: kind })); // prettier-ignore
      const { list } = store.addQuestion(asked({ question: q.question, options: opts, now: NOW, preset, why: q.why })); // prettier-ignore
      return /** @type {Task} */ (list.at(-1)).id;
    },
    q.options[0]?.label ?? "",
  ]);
  kinds.push(["how-far", howFar, howFarLabel("merged")]);
  for (const [kind, file, label] of kinds) {
    const id = file();
    assert.equal(send(id, "let me think about it", true).res.error, undefined, kind);
    const before = store.readTasks();
    const { res, task } = send(id, label);
    assert.match(res.error ?? "", /already closed; nothing was stored/, kind);
    assert.equal(task.answer, undefined, kind);
    assert.deepEqual(store.readTasks(), before, kind);
  }
  assert.equal(readWaysOfWorking(scratch), null);
  assert.equal(answeredPreset(store.readTasks(), WANT), null);
});

test("Other words at the limit are taken whole, quotes and backslashes included", () => {
  const id = howFar();
  const head = 'say "merged" \\ then stop. ';
  const words = head + "x".repeat(MAX_OTHER_WORDS - head.length);
  assert.equal(words.length, MAX_OTHER_WORDS);
  const { res, task } = send(id, words, true);
  assert.equal(res.error, undefined);
  assert.equal(task.other, words);
});

test("Other words over the limit, or none, are refused with a message; nothing is stored", () => {
  const id = howFar();
  const before = store.readTasks();
  const { res, task } = send(id, "y".repeat(MAX_OTHER_WORDS + 1), true);
  assert.match(res.error ?? "", /1001 characters; at most 1000 are taken.*nothing was stored/);
  assert.equal(task.other, undefined);
  assert.deepEqual(store.readTasks(), before);
  assert.match(send(id, "   ", true).res.error ?? "", /got no words; nothing was stored/);
  assert.deepEqual(store.readTasks(), before);
});

test("Other never replaces a recorded click: a closed question refuses it", () => {
  const id = howFar();
  const merged = howFarLabel("merged");
  send(id, merged);
  const { res, task } = send(id, "actually push only", true);
  assert.match(res.error ?? "", /already closed; nothing was stored/);
  assert.equal(task.answer, merged);
  assert.equal(task.other, undefined);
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

test("a question with no preset: typed words are Other, closed with `other`, never `answer` (#288)", () => {
  const { list } = store.addQuestion(asked({ question: "Free question?", now: NOW }));
  const id = /** @type {Task} */ (list.at(-1)).id;
  const { task } = send(id, "anything I like", true);
  assert.equal(task.answer, undefined);
  assert.equal(task.other, "anything I like");
  assert.equal(task.status, "done");
  // An agent's answer (no owner origin) is still recorded as the answer.
  const { list: l2 } = store.addQuestion(asked({ question: "Second?", now: NOW }));
  const id2 = /** @type {Task} */ (l2.at(-1)).id;
  store.applyTaskOp({ op: "update", id: id2, answer: "from an agent", typed: true }, NOW);
  assert.equal(store.readTasks().find((t) => t.id === id2)?.answer, "from an agent");
});

test("answerTurn gives the orchestrator the owner's Other words as his answer; Other approves nothing", () => {
  const id = howFar();
  const { task } = send(id, "merge then stop", true);
  const block = answerTurn(task).message.content[0];
  const text = typeof block === "object" && "text" in block ? block.text : "";
  assert.match(text, /with Other.*\n\nOwner's answer \(Other, his own words\): "merge then stop"/s);
  assert.match(text, /Other approves nothing/);
  assert.match(text, /kind "how-far"/);
  assert.doesNotMatch(text, /Answer: undefined|not recorded|still open/);
});
