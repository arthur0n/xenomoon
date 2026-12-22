// #138: the pure side of the commit split — the kind of a staged path and the subject of each commit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { kindOf, summaryOf, commitPlan } from "./issuekit-commit.split.js";

test("commit split kinds: tests, then docs/chore, then code by extension; the rest is chore", () => {
  const cases = {
    "src/a.test.js": "tests",
    "tests/helper.js": "tests",
    "src/__tests__/x.tsx": "tests",
    "tests/README.md": "tests",
    "README.md": "docs",
    "docs/diagram.svg": "docs",
    "docs/run.sh": "docs",
    "package.json": "docs",
    "package-lock.json": "docs",
    ".github/workflows/ci.yml": "docs",
    Makefile: "docs",
    "src/a.js": "code",
    "hooks/gate.sh": "code",
    "app/x.SWIFT": "code",
    "ui/agent-ui.css": "code",
    "testsuite/a.js": "code",
  };
  for (const [file, kind] of Object.entries(cases)) assert.equal(kindOf(file), kind, file);
});

test("commit split summary: the <type>: prefix (with scope or !) and the trailing (#N) go", () => {
  assert.equal(summaryOf("fix(cli): split it (#5)", "5"), "split it");
  assert.equal(summaryOf("feat!: big (#5)", "5"), "big");
  assert.equal(summaryOf("plain words (#5)", "5"), "plain words");
  assert.equal(summaryOf("fix: (#5)", "5"), "fix:");
});

test("commit split plan: one kind keeps the message verbatim; several get test:/docs:/chore: subjects", () => {
  const msg = "fix: x (#5)\n\nbody";
  assert.deepEqual(commitPlan(["README.md"], msg, "5"), [
    { kind: "docs", paths: ["README.md"], message: msg },
  ]);
  assert.deepEqual(
    commitPlan(["b.md", "a.test.js", "a.js", "c.json"], msg, "5").map((s) => [s.kind, s.message]),
    [
      ["code", msg],
      ["tests", "test: x (#5)"],
      ["docs", "docs: x (#5)"],
    ],
  );
  assert.equal(commitPlan(["a.js", "c.json"], msg, "5")[1]?.message, "chore: x (#5)");
});

test("commit split #140: the split subjects name the issue in the project's form, (issue N) too", () => {
  const msg = "fix: x (issue 5)\n\nbody";
  assert.deepEqual(
    commitPlan(["b.md", "a.test.js", "a.js"], msg, "5", "words").map(
      (s) => s.message.split("\n")[0],
    ),
    ["fix: x (issue 5)", "test: x (issue 5)", "docs: x (issue 5)"],
  );
  assert.equal(commitPlan(["a.js", "c.json"], msg, "5", "words")[1]?.message, "chore: x (issue 5)");
  assert.equal(summaryOf("fix(ui): x (issue 5)", "5", "words"), "x");
});

test("commit split plan (#234): a summary that already cites N gets no second reference, in both forms", () => {
  const subjects = (/** @type {string} */ msg, /** @type {"hash" | "words"} */ form) =>
    commitPlan(["b.md", "a.test.js", "a.js"], msg, "5", form).map((s) => s.message);
  assert.deepEqual(subjects("fix: x (#5, slice 1)", "hash"), ["fix: x (#5, slice 1)", "test: x (#5, slice 1)", "docs: x (#5, slice 1)"]); // prettier-ignore
  assert.deepEqual(subjects("fix: x (issue 5, slice 1)", "words"), ["fix: x (issue 5, slice 1)", "test: x (issue 5, slice 1)", "docs: x (issue 5, slice 1)"]); // prettier-ignore
});
