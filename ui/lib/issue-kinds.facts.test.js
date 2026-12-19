// The fact check on the Triage record (#213): each fact a first Direction question rests on,
// with its verdict and where it was read; at most 8 lines, refused never cut, read back whole.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRecord, renderRecord } from "./issue-kinds.js";

const triage = () => ({
  summary: "the board drops a column",
  severity: "high",
  area: "hub",
  confidence: "medium",
  existsToday: ["ui/hub/board.jsx:40 — renders columns"],
});
const FORM = /`Q<n>\[,Q<n>\]: <fact> — holds\|wrong\|not found — <where read>`/;
/** Eight valid lines, every verdict among them. */
const eight = () =>
  Array.from(
    { length: 8 },
    (_, i) =>
      `Q${i + 1},Q${i + 2}: the board has ${i} columns — ${["holds", "wrong", "not found"][i % 3]} — ui/hub/board.jsx:${i + 10}`,
  );

test("factCheck: each of the three verdicts is accepted and rendered as a nested list line", () => {
  for (const line of [
    "Q1: the board filters by state — holds — ui/hub/board.jsx:40",
    "Q2,Q3: the column has a limit — wrong — ui/hub/column.jsx:12",
    "Q4: a saved layout exists — not found — searched ui/hub for layout",
  ]) {
    const f = { ...triage(), factCheck: [line] };
    assert.deepEqual(checkRecord("triage", f, { issue: 7 }), {}, line);
    const text = renderRecord("triage", f, { issue: 7 });
    assert.ok(text.split("\n").includes("- **Fact check:**"), line);
    assert.ok(text.split("\n").includes(`  - ${line}`), line);
  }
});

test("factCheck: 8 lines fit in a record at the whole limit of 28 and render whole; a 9th is refused", () => {
  const full = {
    ...triage(),
    symptom: "a\nb",
    rootCause: "c\nd",
    productQuestions: ["q1", "q2", "q3"],
    existsToday: ["1", "2", "3", "4", "5"],
    factCheck: eight(),
  };
  assert.equal(renderRecord("triage", full, { issue: 7 }).split("\n").filter(Boolean).length, 28);
  assert.deepEqual(checkRecord("triage", full, { issue: 7 }), {});
  const text = renderRecord("triage", full, { issue: 7 });
  for (const l of eight()) assert.ok(text.includes(`\n  - ${l}`), l);
  const nine = [...eight(), "Q9: one more — holds — a.js:1"];
  const r = checkRecord("triage", { ...triage(), factCheck: nine }, { issue: 7 });
  assert.match(r.error ?? "", /"factCheck" is 9 lines long, over the limit of 8/);
  assert.match(r.error ?? "", FORM);
});

test("factCheck: a line with no verdict or no Q number is refused with the form", () => {
  for (const bad of [
    "Q1: the board filters by state — ui/hub/board.jsx:40",
    "Q1: the board filters by state — maybe — ui/hub/board.jsx:40",
    "the board filters by state — holds — ui/hub/board.jsx:40",
    "Q: the board filters by state — holds — ui/hub/board.jsx:40",
    "Q1: the board filters by state — holds —",
  ]) {
    const r = checkRecord("triage", { ...triage(), factCheck: [bad] }, { issue: 7 });
    assert.match(r.error ?? "", /"factCheck" entry 1 is ".*", not `.*`: write it as `/, bad);
    assert.match(r.error ?? "", FORM, bad);
  }
});

test("factCheck is optional: a triage record without it is still accepted and renders as before", () => {
  assert.deepEqual(checkRecord("triage", triage(), { issue: 7 }), {});
  assert.ok(!renderRecord("triage", triage(), { issue: 7 }).includes("Fact check"));
});
