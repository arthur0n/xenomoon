// #230 review fixes: a question is trimmed first and then checked, so the check sees exactly what
// is stored; a meaning or a why over its limit is refused with the limit named, never cut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileQuestion } from "./tasks-store.question.js";
import { MAX_WHY } from "../../../lib/card-context.js";
import { MAX_MEANING } from "../../../lib/question-preset.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
const NOW = "2026-12-22T00:00:00.000Z";
const WHY = "The theme is built next and needs its colour.";
const BOTH = { upside: "It is ready now.", downside: "It is hard to read." };
const GOLD = { label: "Gold", meaning: "The theme uses the gold palette.", ...BOTH };

/** A question spec with the defaults. @param {Record<string, unknown>} over */
const spec = (over) => ({ question: "Which colour?", agent: "main", now: NOW, why: WHY, options: [GOLD], ...over }); // prettier-ignore

test("a meaning padded with spaces is stored trimmed and whole; one too long once trimmed is refused, nothing filed", () => {
  /** @type {Task[]} */
  const list = [];
  const meaning = "The theme uses the bronze palette.";
  const padded = { label: "Bronze", meaning: `${" ".repeat(300)}${meaning}`, ...BOTH };
  assert.equal(fileQuestion(list, spec({ options: [GOLD, padded] })), undefined);
  assert.deepEqual(list[0]?.options, [GOLD, { label: "Bronze", meaning, ...BOTH }]);
  /** @type {Task[]} */
  const none = [];
  const long = { label: "Bronze", meaning: `  ${"b".repeat(MAX_MEANING + 1)}  ` };
  const refusal = fileQuestion(none, spec({ options: [GOLD, long] }));
  assert.match(refusal ?? "", /"meaning" of "Bronze" has 301 characters \(at most 300\)/);
  assert.equal(none.length, 0);
});

test("a why over the limit is refused naming it, on a new question and on the duplicate path; nothing changes", () => {
  /** @type {Task[]} */
  const list = [];
  const long = "w".repeat(MAX_WHY + 1);
  const refusal = fileQuestion(list, spec({ why: long }));
  assert.match(refusal ?? "", /"why" has 501 characters \(at most 500\)/);
  assert.equal(list.length, 0);
  assert.equal(fileQuestion(list, spec({})), undefined);
  /** @type {Task[]} */
  const before = structuredClone(list);
  assert.match(fileQuestion(list, spec({ why: long, askedBy: "k2" })) ?? "", /at most 500/);
  assert.deepEqual(list, before);
  // A why of exactly the limit, padded, is filed trimmed.
  const fits = "w".repeat(MAX_WHY);
  assert.equal(fileQuestion(list, spec({ why: `  ${fits}  ` })), undefined);
  assert.equal(list[0]?.why, fits);
});

test("an option keeps its upside and downside, trimmed, on a new question and on a refresh (#350)", () => {
  /** @type {Task[]} */
  const list = [];
  const first = GOLD;
  assert.equal(fileQuestion(list, spec({ options: [{ ...first, upside: ` ${first.upside} ` }] })), undefined); // prettier-ignore
  assert.deepEqual(list[0]?.options, [first]);
  const next = { ...first, downside: "It costs a new palette." };
  assert.equal(fileQuestion(list, spec({ options: [next] })), undefined);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0]?.options, [next]);
});
