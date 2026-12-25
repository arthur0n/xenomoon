// design-tests (#241): the unit test a "Test and proof" line names, read by one parser. Pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDesignTests, testLineOf, unitTestLineError, MAX_UNIT_TESTS, UNIT_TEST_FORM, UNIT_TEST_NONE } from "./design-tests.js"; // prettier-ignore
import { renderDesign } from "./issue-texts.js";
import { checkRecord } from "./issue-kinds.js";

const PROOF = "For this change, prove it works with npm run hub.";

test("each of new, changed and existing with a file is read, with its kind", () => {
  for (const kind of ["new", "changed", "existing"]) {
    const r = parseDesignTests(`unit test: ${kind} ui/lib/a.test.js. ${PROOF}`);
    assert.deepEqual(r, { form: "tests", tests: [{ kind, file: "ui/lib/a.test.js" }] });
  }
});

test("several files are read, split by commas or and, up to the end of the sentence", () => {
  const line =
    "unit test: new ui/lib/design-tests.test.js, new ui/server/cli/issuekit-record.tests.test.js, changed ui/server/features/tasks/outside-landing.proof.test.js.\n" +
    PROOF;
  assert.deepEqual(parseDesignTests(line), {
    form: "tests",
    tests: [
      { kind: "new", file: "ui/lib/design-tests.test.js" },
      { kind: "new", file: "ui/server/cli/issuekit-record.tests.test.js" },
      { kind: "changed", file: "ui/server/features/tasks/outside-landing.proof.test.js" },
    ],
  });
  const and = parseDesignTests("Unit test: Changed ./a.test.js and existing b.test.js");
  assert.deepEqual(and, {
    form: "tests",
    tests: [
      { kind: "changed", file: "a.test.js" },
      { kind: "existing", file: "b.test.js" },
    ],
  });
});

test("none with a reason is read; none without a reason is a wrong form", () => {
  assert.deepEqual(parseDesignTests(`unit test: none, text only. ${PROOF}`), {
    form: "none",
    reason: "text only",
  });
  for (const bad of [
    "unit test: none",
    "unit test: none. x",
    "unit test: none, <reason>",
    "unit test: none text",
  ])
    assert.equal(parseDesignTests(bad).form, "bad", bad);
});

test("a line with no unit test is absent; a placeholder, an absolute path or no kind is a wrong form", () => {
  assert.deepEqual(parseDesignTests(`unit tests. ${PROOF}`), { form: "absent" });
  assert.deepEqual(parseDesignTests(undefined), { form: "absent" });
  for (const bad of [
    "unit test: new <file>",
    "unit test: new /abs/a.test.js",
    "unit test: new ../a.test.js",
    "unit test: a.test.js",
  ])
    assert.equal(parseDesignTests(bad).form, "bad", bad);
});

test("unitTestLineError refuses a line with no unit test or with none and no reason, and shows the form", () => {
  for (const line of [PROOF, `unit test: none. ${PROOF}`]) {
    const e = unitTestLineError("Test and proof", line) ?? "";
    assert.match(e, /^the line "Test and proof" (does not name its unit test|names its unit test in a wrong form)/); // prettier-ignore
    assert.ok(e.includes(`"${UNIT_TEST_FORM}"`) && e.includes(`"${UNIT_TEST_NONE}"`), e);
  }
  assert.equal(
    unitTestLineError("Test and proof", `unit test: existing a.test.js. ${PROOF}`),
    null,
  );
  assert.equal(unitTestLineError("Test and proof", `unit test: none, text only. ${PROOF}`), null);
});

test("one limit: a Design line with MAX_UNIT_TESTS tests passes and a QA and a Review pass can carry them all; one more is refused at the line", () => {
  const files = Array.from({ length: MAX_UNIT_TESTS + 1 }, (_, i) => `t${i}.test.js`);
  const at = files.slice(0, MAX_UNIT_TESTS);
  assert.equal(unitTestLineError("Test and proof", `unit test: ${at.map((f) => `new ${f}`).join(", ")}. ${PROOF}`), null); // prettier-ignore
  const over = unitTestLineError("Test and proof", `unit test: ${files.map((f) => `new ${f}`).join(", ")}. ${PROOF}`) ?? ""; // prettier-ignore
  assert.match(over, new RegExp(`names ${MAX_UNIT_TESTS + 1} unit tests; a QA or Review record carries at most ${MAX_UNIT_TESTS}`)); // prettier-ignore
  const sha = "a".repeat(40);
  const qa = { verdict: "PASS", validate: "ok", build: "ok", test: "ok", smoke: "n-a", regressionTest: "a.test.js::x — yes", tree: "holds the change", head: "aaaaaaa", verified: sha, content: sha }; // prettier-ignore
  const review = { verdict: "pass", probed: "the diff", findings: ["none"], testGuardsBug: "yes — red before", head: "aaaaaaa", verified: sha, content: sha }; // prettier-ignore
  assert.equal(checkRecord("qa", { ...qa, unitTest: at.map((f) => `${f} — ran green`) }, { issue: 7 }).error, undefined); // prettier-ignore
  assert.equal(checkRecord("review", { ...review, unitTest: at.map((f) => `${f} — covers the change`) }, { issue: 7 }).error, undefined); // prettier-ignore
});

test("testLineOf reads the Test and proof line back from a published Design comment", () => {
  const test = `unit test: new a.test.js, changed b.test.js.\n${PROOF}`;
  const lines = { ui: "x", api: "x", server: "x", db: "x", external: "x", deploy: "x", test, notDelivered: "none" }; // prettier-ignore
  const body = renderDesign({ lines, slices: [{ n: 1, title: "T", text: "t", done: false }], approvedAt: "" }, { issue: 7 }); // prettier-ignore
  assert.equal(testLineOf(body), test);
  assert.equal(testLineOf("## 🔬 DESIGN — #7\n\n- **UI:** x"), null);
});
