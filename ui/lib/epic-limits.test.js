// node:test coverage for the pure epic limits (ui/lib/epic-limits.js, issue #114): each limit at
// its exact boundary, what a refusal names, blank lines, code points and the "already over" rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EPIC_LIMITS,
  entryError,
  grownError,
  inputError,
  longer,
  sectionLimit,
} from "./epic-limits.js";

/** @param {number} n @returns {string} n non-blank lines of one character */
const lines = (n) => Array.from({ length: n }, () => "a").join("\n");

test("the limits are the documented numbers and frozen", () => {
  assert.deepEqual(EPIC_LIMITS, {
    entry: { lines: 3, chars: 400 },
    title: { lines: 1, chars: 100 },
    goal: { lines: 5, chars: 800 },
    section: { lines: 40, chars: 6000 },
    body: { lines: 150, chars: 16000 },
  });
  assert.ok(Object.isFrozen(EPIC_LIMITS) && Object.isFrozen(EPIC_LIMITS.entry));
  assert.equal(sectionLimit("Goal"), EPIC_LIMITS.goal);
  assert.equal(sectionLimit("Notes"), EPIC_LIMITS.section);
});

test("an entry: 400 characters and 3 lines pass, 401 and 4 are refused with the measure", () => {
  assert.equal(entryError("Notes", "x".repeat(400)), null);
  assert.equal(entryError("Notes", lines(3)), null);
  assert.match(
    entryError("Open decisions", "x".repeat(401)) ?? "",
    /the new entry in "Open decisions" is 401 characters long, over the limit of 400/,
  );
  assert.match(
    entryError("Slices", lines(4)) ?? "",
    /the new entry in "Slices" is 4 lines long, over the limit of 3/,
  );
});

test("the title: 100 characters and 1 line pass, 101 and 2 are refused", () => {
  assert.equal(inputError({ title: "t".repeat(100) }), null);
  assert.match(
    inputError({ title: "t".repeat(101) }) ?? "",
    /the title is 101 characters long, over the limit of 100/,
  );
  assert.match(
    inputError({ title: "a\nb" }) ?? "",
    /the title is 2 lines long, over the limit of 1/,
  );
});

test("the Goal: 800 characters and 5 lines pass, 801 and 6 are refused", () => {
  const goal = sectionLimit("Goal");
  const what = 'the section "Goal"';
  assert.equal(grownError(what, "", "g".repeat(800), goal), null);
  assert.equal(grownError(what, "", lines(5), goal), null);
  assert.match(
    grownError(what, "", "g".repeat(801), goal) ?? "",
    /the section "Goal" is 801 characters long, over the limit of 800/,
  );
  assert.match(
    grownError(what, "", lines(6), goal) ?? "",
    /the section "Goal" is 6 lines long, over the limit of 5/,
  );
});

test("another section: 40 lines and 6000 characters pass, 41 and 6001 are refused", () => {
  const limit = sectionLimit("Notes");
  const what = 'the section "Notes"';
  assert.equal(grownError(what, "", lines(40), limit), null);
  assert.equal(grownError(what, "", "n".repeat(6000), limit), null);
  assert.match(grownError(what, "", lines(41), limit) ?? "", /41 lines long, over the limit of 40/);
  assert.match(
    grownError(what, "", "n".repeat(6001), limit) ?? "",
    /6001 characters long, over the limit of 6000/,
  );
});

test("the whole body: 150 lines and 16000 characters pass, 151 and 16001 are refused", () => {
  const what = "the whole epic body";
  assert.equal(grownError(what, "", lines(150), EPIC_LIMITS.body), null);
  assert.equal(grownError(what, "", "b".repeat(16000), EPIC_LIMITS.body), null);
  assert.match(
    grownError(what, "", lines(151), EPIC_LIMITS.body) ?? "",
    /the whole epic body is 151 lines long, over the limit of 150/,
  );
  assert.match(
    grownError(what, "", "b".repeat(16001), EPIC_LIMITS.body) ?? "",
    /16001 characters long, over the limit of 16000/,
  );
});

test("blank lines do not count as lines", () => {
  const spaced = Array.from({ length: 40 }, () => "a").join("\n\n  \n");
  assert.equal(grownError("x", "", spaced, sectionLimit("Notes")), null);
  assert.equal(grownError("x", "", "a\n\n\n\nb", { lines: 2, chars: 100 }), null);
  assert.match(grownError("x", "", "a\nb\nc", { lines: 2, chars: 100 }) ?? "", /3 lines long/);
});

test("characters are code points: 400 emoji pass an entry, 401 do not", () => {
  assert.equal(entryError("Notes", "😀".repeat(400)), null);
  assert.match(entryError("Notes", "😀".repeat(401)) ?? "", /is 401 characters long/);
});

test("an over-limit text: same size and shorter pass, one character longer is refused", () => {
  const limit = sectionLimit("Notes");
  const before = lines(42);
  assert.equal(grownError("s", before, before, limit), null, "same size");
  assert.equal(grownError("s", before, lines(41), limit), null, "shorter, still over");
  const wide = "w".repeat(6001);
  assert.equal(grownError("s", wide, wide, limit), null);
  assert.equal(grownError("s", wide, "w".repeat(6000), limit), null);
  const e = grownError("s", wide, "w".repeat(6002), limit) ?? "";
  assert.match(e, /6002 characters long, over the limit of 6000/);
  assert.match(e, /already over the limit before this op, and this op makes it longer/);
});

test("an over-limit text with fewer lines but more characters is refused", () => {
  const before = Array.from({ length: 42 }, () => "ab").join("\n");
  const after = Array.from({ length: 41 }, () => "abcdef").join("\n");
  assert.equal(longer(before, after), true);
  assert.match(grownError("s", before, after, sectionLimit("Notes")) ?? "", /already over/);
  // more lines, fewer characters is longer too
  assert.equal(longer("aaaa", "a\nb"), true);
});

test("growing past a limit from inside it is refused without the already-over note", () => {
  const e = grownError("s", lines(40), lines(41), sectionLimit("Notes")) ?? "";
  assert.match(e, /41 lines long/);
  assert.doesNotMatch(e, /already over/);
});

test("an input with a comment mark is refused naming the field; other fields have no size limit", () => {
  assert.match(inputError({ question: "a <!-- b" }) ?? "", /the question contains "<!--"/);
  assert.match(inputError({ answer: "a --> b" }) ?? "", /the answer contains "-->"/);
  assert.equal(inputError({ question: "q".repeat(5000), goal: undefined, name: "" }), null);
});

// ── fix round 2 (#114): no whitespace form can hide a heading ─────────────────────────────

test("a heading after any whitespace JS trimStart removes is refused; #42 and a mid-line # pass", () => {
  for (const ws of ["\u00a0", "\ufeff", "\u3000", "\v", "\f", "\u2003", " \u00a0\t"])
    assert.match(
      inputError({ question: `q\n${ws}## Goal\ninjected` }) ?? "",
      /the question has a line that starts with "#"/,
      JSON.stringify(ws),
    );
  for (const text of ["#42 is the bug", "see #42", "a # mid-line", "q\n\u00a0#42", "C# and F#"])
    assert.equal(inputError({ question: text }), null, text);
});
