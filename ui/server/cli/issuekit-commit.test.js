// issuekit commit --force --reason (#114 delivery c): the reason of an override is one line of
// at most 300 characters. A fake gh records every call; nothing reaches gh or the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { recordOverrideOrRefuse, REASON_MAX } from "./issuekit-commit.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */

function fakeGh() {
  /** @type {string[][]} */
  const calls = [];
  /** @param {string[]} args @returns {RunResult} */
  const gh = (args) => {
    calls.push(args);
    return { status: 0, out: "", err: "" };
  };
  return { gh, calls };
}

/** @param {string} reason @param {ReturnType<typeof fakeGh>} fake */
const override = (reason, fake) => {
  recordOverrideOrRefuse("octo/app", "7", { force: true, reason }, "ask", "no QA", fake.gh);
};

test("commit override: a reason over one line of 300 characters is refused; nothing is posted", () => {
  assert.equal(REASON_MAX, 300);
  for (const reason of ["a".repeat(301), "Arthur decided\nbecause"]) {
    const fake = fakeGh();
    assert.throws(() => {
      override(reason, fake);
    }, /over the limit of one line of 300 characters: shorten it .*Nothing was posted or committed/);
    assert.equal(fake.calls.length, 0);
  }
});

test("commit override: 301 characters and a trailing or CRLF line end are refused; nothing is posted", () => {
  for (const reason of ["é".repeat(301), "a\n", "a\r\nb"]) {
    const fake = fakeGh();
    assert.throws(() => {
      override(reason, fake);
    }, /Nothing was posted or committed/);
    assert.equal(fake.calls.length, 0, JSON.stringify(reason));
  }
});

test("commit override: no reason (empty, missing, a bare flag) is refused with the 'human decides' message; nothing is posted", () => {
  for (const reason of /** @type {Array<string | boolean | undefined>} */ (["", true, undefined])) {
    const fake = fakeGh();
    assert.throws(() => {
      recordOverrideOrRefuse("octo/app", "7", { force: true, reason }, "ask", "no QA", fake.gh);
    }, /A human decides this one/);
    assert.equal(fake.calls.length, 0);
  }
});

test("commit override: a reason of only spaces is no reason; nothing is posted", () => {
  for (const reason of [" ", "   ", "\t "]) {
    const fake = fakeGh();
    assert.throws(() => {
      override(reason, fake);
    }, /A human decides this one.*\n.*a reason is required.*Nothing was posted or committed/s);
    assert.equal(fake.calls.length, 0, JSON.stringify(reason));
  }
});

test("commit override: a CR anywhere, a trailing one too, is more than one line; nothing is posted", () => {
  for (const reason of ["a\r", "a\rb", "\ra", "a \r "]) {
    const fake = fakeGh();
    assert.throws(() => {
      override(reason, fake);
    }, /the --reason is more than one line.*Nothing was posted or committed/);
    assert.equal(fake.calls.length, 0, JSON.stringify(reason));
  }
});

test("commit override: the limit counts the trimmed reason; spaces around it are not posted", () => {
  const fake = fakeGh();
  override(`  ${"é".repeat(300)}  `, fake);
  assert.equal(fake.calls.length, 1);
  assert.ok(fake.calls[0]?.[6]?.includes(`**Reason given:** ${"é".repeat(300)}\n`));
  const fake2 = fakeGh();
  assert.throws(() => {
    override(` ${"é".repeat(301)} `, fake2);
  }, /301 characters long/);
  assert.equal(fake2.calls.length, 0);
});

test("commit override: a reason of 300 characters posts the same comment as before", () => {
  const fake = fakeGh();
  const reason = "é".repeat(300);
  override(reason, fake);
  assert.equal(fake.calls.length, 1);
  assert.deepEqual(fake.calls[0]?.slice(0, 6), [
    "issue",
    "comment",
    "7",
    "-R",
    "octo/app",
    "--body",
  ]);
  assert.equal(
    fake.calls[0]?.[6],
    `## ⚠️ COMMIT GATE OVERRIDDEN\n\n**Gate said:** ask — no QA\n**Reason given:** ${reason}\n\n*issuekit commit --force*`,
  );
});
