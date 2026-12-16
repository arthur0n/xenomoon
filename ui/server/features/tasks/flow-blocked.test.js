// #177: the self-retry count of a blocked record: which refusals the agent runs again itself, the
// try number a new refusal gets, and when the record is still the agent's own work.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SELF_RETRY, faultLine, nextTries, selfRetryPending } from "./flow-blocked.js";

/** A record with `code` and, when given, `tries`. @param {string} code @param {number} [tries] */
const rec = (code, tries) => ({ key: `h:${code}`, code, text: "t", part: "push", at: "now", ...(tries ? { tries } : {}) }); // prettier-ignore

test("SELF_RETRY: the push refusals only", () => {
  assert.deepEqual([...SELF_RETRY].sort(), ["push-refused", "push-unread"]);
});

test("nextTries: counts on after a self-retry record (missing tries = 1); else 1", () => {
  assert.equal(nextTries(undefined, "push-refused"), 1);
  assert.equal(nextTries(rec("push-refused"), "push-refused"), 2);
  assert.equal(nextTries(rec("push-refused", 2), "push-unread"), 3);
  assert.equal(nextTries(rec("merge-refused", 4), "push-refused"), 1);
  assert.equal(nextTries(rec("push-refused", 1), "merge-refused"), 1);
});

test("selfRetryPending: a self-retry record under 2 tries; a missing tries is 1", () => {
  assert.equal(selfRetryPending(rec("push-refused")), true);
  assert.equal(selfRetryPending(rec("push-unread", 1)), true);
  assert.equal(selfRetryPending(rec("push-refused", 2)), false);
  assert.equal(selfRetryPending(rec("push-owner")), false);
  assert.equal(selfRetryPending(undefined), false);
});

test("faultLine: the first '•' line before any git line", () => {
  const text = "To github.com:o/r.git\n! [rejected] a -> a (fetch first)\n• push refused: the branch is behind\nerror: x"; // prettier-ignore
  assert.equal(faultLine(text), "• push refused: the branch is behind");
});

test("faultLine: else the first git '! [rejected]', 'error:' or 'fatal:' line", () => {
  assert.equal(faultLine("hint: pull first\n! [rejected] a -> a (fetch first)\nerror: failed"), "! [rejected] a -> a (fetch first)"); // prettier-ignore
  assert.equal(faultLine("hint: x\nerror: failed to push some refs"), "error: failed to push some refs"); // prettier-ignore
  assert.equal(faultLine("hint: x\nfatal: could not read from remote"), "fatal: could not read from remote"); // prettier-ignore
});

test("faultLine: else the first non-empty line not starting 'To '", () => {
  assert.equal(faultLine("\nTo github.com:o/r.git\n  push-check printed no push\nmore"), "push-check printed no push"); // prettier-ignore
});

test("faultLine: a '! [remote rejected]' line wins over the generic error; never empty", () => {
  const text = "To github.com:o/r.git\r\n ! [remote rejected] a -> a (protected branch hook declined)\r\nerror: failed to push some refs"; // prettier-ignore
  assert.equal(faultLine(text), "! [remote rejected] a -> a (protected branch hook declined)");
  assert.equal(faultLine(""), "the push failed");
  assert.equal(faultLine("To github.com:o/r.git\r\n"), "the push failed");
});

test("faultLine: cut at 200 characters", () => {
  assert.equal(faultLine(`fatal: ${"x".repeat(300)}`).length, 200);
});
