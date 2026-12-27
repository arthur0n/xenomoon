// #265 slice 3: a branch named for a repo key (`fix/x-1-<slug>`) reads as `x#1` given the repo names,
// with repo keys on (MULTI_REPO_KEYS, slice 4); every other branch reads as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MULTI_REPO_KEYS } from "./issue-ref.js";
import { branchIsForIssue, issueNamePart, issueOfBranch } from "./branch-issue.js";

const REPOS = ["x", "y", "z"];

// The one-repo check with the switch on: no repo names, or the one repo's own name, change nothing.
test("switch on, one-repo project: fix/12-<slug> reads as 12 whatever repo names are given", () => {
  assert.equal(MULTI_REPO_KEYS, true);
  for (const repos of [[], ["alpha-app"]]) {
    assert.equal(issueOfBranch("fix/12-retry-twice", repos), "12");
    assert.equal(branchIsForIssue("fix/12-retry-twice", "12"), true);
  }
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
  // #283: in its home repo the number names the key's issue too; never another number or repo.
  assert.equal(branchIsForIssue("fix/1-thing", "x#1", { inHome: true }), true);
  assert.equal(branchIsForIssue("fix/x-1-thing", "x#1", { inHome: true }), true);
  assert.equal(branchIsForIssue("fix/2-thing", "x#1", { inHome: true }), false);
  assert.equal(branchIsForIssue("fix/y-1-thing", "x#1", { inHome: true }), false);
});

test("issueNamePart: x-1 for a repo key, the number for a bare one", () => {
  assert.equal(issueNamePart("x#1"), "x-1");
  assert.equal(issueNamePart("12"), "12");
  assert.equal(issueNamePart(12), "12");
});

test("a repo name outside a-z0-9 (api_v2) is named kebab, and its branch reads back as its key", () => {
  assert.equal(issueNamePart("api_v2#12"), "api-v2-12");
  assert.equal(issueOfBranch("fix/api-v2-12-thing", ["x", "api_v2"]), "api_v2#12");
  assert.equal(branchIsForIssue("fix/api-v2-12-thing", "api_v2#12"), true);
  assert.equal(issueOfBranch("fix/x-12-thing", ["x", "api_v2"]), "x#12");
});
