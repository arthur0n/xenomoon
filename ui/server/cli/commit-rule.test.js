// The commit rule (#161): what commitRuleWhy refuses and passes, and the commit-method template
// that must itself follow the rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { commitRuleWhy } from "./commit-rule.js";

const SKILL = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..", "..", "..", "plugin", "skills", "commit-method", "SKILL.md",
); // prettier-ignore

test("commit rule: refuses 3 body lines, and 2 lines with a blank between them", () => {
  assert.match(commitRuleWhy("fix: x\n\none\ntwo\nthree"), /3 lines .*at most 2/);
  assert.match(commitRuleWhy("fix: x\n\none\n\ntwo"), /3 lines .*blank lines count/);
});

test("commit rule: refuses a non-blank line 2", () => {
  assert.match(commitRuleWhy("fix: x\nbody"), /line 2 .*not blank/);
});

test("commit rule: refuses a Co-Authored-By line in any letter case", () => {
  assert.match(commitRuleWhy("fix: x\n\nco-authored-by: A <a@example.invalid>"), /Co-Authored-By/);
  assert.match(
    commitRuleWhy("fix: x\n\n  Co-Authored-By \t: A <a@example.invalid>"),
    /Co-Authored-By/,
  );
  assert.match(commitRuleWhy("fix: x\n\nCo-Authored-By: A <a@example.invalid>"), /Co-Authored-By/);
});

test("commit rule: passes a subject only, and subject + blank + 2 lines; outer blank lines dropped", () => {
  assert.equal(commitRuleWhy("fix: x"), "");
  assert.equal(commitRuleWhy("fix: x\n\none\ntwo"), "");
  assert.equal(commitRuleWhy("\n\nfix: x\r\n\r\none\ntwo\n\n"), "");
});

test("commit rule: the commit-method SKILL.md template follows the rule", () => {
  const text = readFileSync(SKILL, "utf8");
  const block = /\*\*The message threads the commit to its issue:\*\*\n\n```\n([\s\S]*?)```/.exec(
    text,
  );
  assert.ok(block?.[1], "the template block is in SKILL.md");
  assert.equal(commitRuleWhy(block[1]), "");
  assert.doesNotMatch(text, /co-authored-by/i);
});
