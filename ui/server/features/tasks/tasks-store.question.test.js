// addQuestion on the real store: a preset question keeps its fields, the same question coalesces,
// options are clamped on a new question and on a refresh, and one without its why or an option's
// meaning is refused with nothing written. GAME_DIR is a temp project set before the import.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { ASK_WHY, asked, meant } from "./question-test-support.js";

const scratch = testTempDir("xeno-question-");
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

// #124 row 10: a preset question keeps `kind: "question"` and carries preset, repo and issue; a
// free question carries none. Options may be `{ label, meaning }`, clamped on both store paths.
test("store: a preset question keeps its fields beside kind question; a free one has none", () => {
  const now = "2026-12-04T00:00:00.000Z";
  store.addQuestion(asked({ question: "How far?", now, preset: { preset: "how-far", repo: "acme/app", issue: 7 } })); // prettier-ignore
  store.addQuestion(asked({ question: "Free?", options: meant(["a"]), now }));
  const [preset, free] = store.readTasks();
  assert.equal(preset?.kind, "question");
  assert.deepEqual([preset?.preset, preset?.repo, preset?.issue], ["how-far", "acme/app", 7]);
  assert.equal(free?.kind, "question");
  assert.deepEqual([free?.preset, free?.repo, free?.issue], [undefined, undefined, undefined]);
});

test("store: a same-title preset question for another issue is a new task, the same one coalesces", () => {
  const now = "2026-12-04T00:00:00.000Z";
  const p = { preset: /** @type {const} */ ("how-far"), repo: "acme/app", issue: 7 };
  store.addQuestion(asked({ question: "How far?", now, preset: p }));
  store.addQuestion(asked({ question: "How far?", now, preset: { ...p, issue: 8 } }));
  store.addQuestion(asked({ question: "How far?", now, preset: p }));
  assert.deepEqual(
    store.readTasks().map((t) => t.issue),
    [7, 8],
  );
});

// A meaning over its limit is refused, never cut (#230, tasks-store.question.limits.test.js): here
// each meaning fits, and the count and the labels are clamped.
test("store: object options are clamped on a new question and on a coalesced refresh", () => {
  const now = "2026-12-04T00:00:00.000Z";
  const opts = Array.from({ length: 10 }, (_, i) => ({
    label: `${i}`.padEnd(200, "x"),
    meaning: "m".repeat(300),
    upside: "u",
    downside: "d",
  }));
  const kept = { meaning: "m".repeat(300), upside: "u", downside: "d" };
  store.addQuestion(asked({ question: "Pick?", options: opts, now }));
  const fresh = store.readTasks()[0]?.options ?? [];
  store.addQuestion(asked({ question: "Pick?", options: [...opts, ...meant(["plain"])].slice(-3), now })); // prettier-ignore
  const refreshed = store.readTasks()[0]?.options ?? [];
  assert.equal(fresh.length, 8);
  assert.deepEqual(fresh[0], { label: "0".padEnd(120, "x"), ...kept });
  assert.deepEqual(refreshed, [
    { label: "8".padEnd(120, "x"), ...kept },
    { label: "9".padEnd(120, "x"), ...kept },
    ...meant(["plain"]),
  ]);
});

test("store: addQuestion refuses a question without why or option meanings and writes nothing", () => {
  const now = "2026-12-04T00:00:00.000Z";
  const noWhy = store.addQuestion({ question: "No why?", agent: "main", now });
  assert.match(noWhy.refusal ?? "", /no "why"/);
  const bare = store.addQuestion(asked({ question: "Bare?", options: ["x"], now }));
  assert.match(bare.refusal ?? "", /"meaning" .* for "x"/);
  assert.deepEqual(store.readTasks(), []);
  const ok = store.addQuestion(asked({ question: "Fine?", options: meant(["x"]), now }));
  assert.equal(ok.refusal, undefined);
  assert.equal(store.readTasks()[0]?.why, ASK_WHY);
});
