// The interviewer reads the Triage fact check with `issuekit show <#> --piece triage` (#213,
// Codex P2): that path prints the record whole, so no checked fact or verdict is cut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderRecord } from "../../lib/issue-kinds.js";
import { pieceOf } from "./issuekit-show.js";

test("issuekit show --piece triage gives the 8 fact-check lines back whole", () => {
  const facts = Array.from(
    { length: 8 },
    (_, i) => `Q${i + 1}: the board has ${i} columns — holds — ui/hub/board.jsx:${i + 10}`,
  );
  const fields = {
    summary: "the board drops a column",
    severity: "high",
    area: "hub",
    confidence: "medium",
    symptom: "s".repeat(399),
    rootCause: "r".repeat(399),
    productQuestions: ["q1", "q2", "q3"],
    factCheck: facts,
  };
  const body = renderRecord("triage", fields, { issue: 7 });
  const issue = { number: 7, title: "t", body: "", comments: [{ body }] };
  const read = pieceOf(/** @type {any} */ (issue), "triage");
  assert.equal(read, body);
  for (const l of facts) assert.ok(read.includes(`\n  - ${l}`), l);
});
