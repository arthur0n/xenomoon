// #265 slice 3: a branch named for a repo key (`fix/x-1-<slug>`) reads as `x#1` given the repo names,
// only while repo keys are on; every other branch, and every branch while keys are off, reads as before.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  branchIsForIssue,
  issueNamePart,
  issueOfBranch,
  setBranchKeysForTests,
} from "./branch-issue.js";

const REPOS = ["x", "y", "z"];
beforeEach(() => {
  setBranchKeysForTests(true);
});
afterEach(() => {
  setBranchKeysForTests(undefined);
});

test("keys off: repo names change nothing, every branch reads as before slice 3", () => {
  setBranchKeysForTests(false);
  assert.equal(issueOfBranch("fix/api-2-retries", ["api"]), null);
  assert.equal(issueOfBranch("fix/12-2-retries", ["12"]), "12");
  assert.equal(branchIsForIssue("fix/x-1-thing", "x#1"), false);
});

test("a keyed branch reads as its key when the repo is one of the project's", () => {
  assert.equal(issueOfBranch("fix/x-1-thing", REPOS), "x#1");
  assert.equal(issueOfBranch("feat/team/y-12-two-words", REPOS), "y#12");
  assert.equal(issueOfBranch("fix/X-3-upper", REPOS), "x#3", "the repo name is case-blind");
  assert.equal(issueOfBranch("fix/alpha-app-7-a", ["alpha", "alpha-app"]), "alpha-app#7", "the longest repo name wins"); // prettier-ignore
});

test("today's branches read as before, with or without repo names", () => {
  for (const repos of [[], REPOS]) {
    assert.equal(issueOfBranch("fix/12-thing", repos), "12");
    assert.equal(issueOfBranch("fix/012-thing", repos), "012");
    assert.equal(issueOfBranch("12-thing", repos), null, "no prefix");
    assert.equal(issueOfBranch("main", repos), null);
    assert.equal(issueOfBranch("fix/w-1-thing", repos), null, "w is no repo");
  }
  assert.equal(issueOfBranch("fix/x-1-thing"), null, "no repo names: a keyed branch names none");
});

test("branchIsForIssue: a repo key matches only its own branch", () => {
  assert.equal(branchIsForIssue("fix/x-1-thing", "x#1"), true);
  assert.equal(branchIsForIssue("fix/1-thing", "x#1"), false);
  assert.equal(branchIsForIssue("fix/y-1-thing", "x#1"), false);
  assert.equal(branchIsForIssue("fix/x-1-thing", "1"), false);
  assert.equal(branchIsForIssue("fix/1-thing", "1"), true, "today");
});

test("issueNamePart: x-1 for a repo key, the number for a bare one", () => {
  assert.equal(issueNamePart("x#1"), "x-1");
  assert.equal(issueNamePart("12"), "12");
  assert.equal(issueNamePart(12), "12");
});
