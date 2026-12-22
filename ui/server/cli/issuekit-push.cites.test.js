// The push check's cite reader (#234): citedIssues reads a commit subject with the one reader,
// issueRefsIn (ui/lib/github-context.js). No repo, no gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { citedIssues } from "./issuekit-push.js";

test("citedIssues, the push check's reader (#234): (#N, slice K) and (#A, #B) in both forms; PR #9 and #23 for #234 are not", () => {
  const hash = [{ subject: "a (#234, slice 1)" }, { subject: "b (#147, #76)" }, { subject: "c (PR #9)" }]; // prettier-ignore
  assert.deepEqual(citedIssues(hash), ["234", "147", "76"]);
  const words = [{ subject: "a (issue 234, slice 1)" }, { subject: "b (issue 147, issue 76)" }]; // prettier-ignore
  assert.deepEqual(citedIssues(words, "words"), ["234", "147", "76"]);
  assert.equal(citedIssues(hash).includes("23"), false);
});
