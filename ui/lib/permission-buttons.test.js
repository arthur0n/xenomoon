import { test } from "node:test";
import assert from "node:assert/strict";
import { passIssue } from "./permission-buttons.js";

test("passIssue keeps a positive safe issue number, as a number or as digits", () => {
  assert.equal(passIssue(42), 42);
  assert.equal(passIssue("42"), 42);
});

test("passIssue refuses a number past the safe range, zero and a fraction", () => {
  assert.equal(passIssue(Number.MAX_SAFE_INTEGER + 2), 0);
  assert.equal(passIssue(0), 0);
  assert.equal(passIssue(1.5), 0);
});
