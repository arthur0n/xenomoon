// #265 slice 3: a keyed issue is cited `(x#1)`; a bare one `(#1)` as today, and a plain `(#1)` reads
// as before in every text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { citesIssue, gateIssueRef, issueKeysIn, issueRefsIn, renderIssueRef } from "./github-context.js"; // prettier-ignore
import { testTempDir } from "./test-temp-dir.js";

const WS = realpathSync(testTempDir("xm-gh-keys-"));
mkdirSync(path.join(WS, ".xenomoon"));
writeFileSync(path.join(WS, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: ["x", "y", "z"].map((n) => ({ name: n, path: n, remote: n === "z" ? `git@example.invalid:o/${n}.git` : `git@github.com:o/${n}.git` })) })); // prettier-ignore
for (const n of ["x", "y", "z"]) mkdirSync(path.join(WS, n));

test("gateIssueRef: a repo key is read at its home and cited (x#1); a number as before", () => {
  const none = () => null;
  assert.deepEqual(gateIssueRef(path.join(WS, "y"), "x#1", none), { issuesRepo: "o/x", ref: "(x#1)", codeRepo: "o/y", repos: 3 }); // prettier-ignore
  assert.deepEqual(gateIssueRef(path.join(WS, "y"), 1, none), { issuesRepo: "", ref: "(#1)", codeRepo: "o/y", repos: 3 }); // prettier-ignore
  assert.throws(() => gateIssueRef(path.join(WS, "y"), "z#1", none), /not a GitHub repo of this workspace/); // prettier-ignore
  assert.throws(() => gateIssueRef(path.join(WS, "y"), "w#1", none), /not a GitHub repo of this workspace/); // prettier-ignore
});

test("renderIssueRef: a repo key is (x#1) in either form; a number as today", () => {
  assert.equal(renderIssueRef("x#1", "hash"), "(x#1)");
  assert.equal(renderIssueRef("Y#12", "words"), "(y#12)");
  assert.equal(renderIssueRef(56, "hash"), "(#56)");
  assert.equal(renderIssueRef("56", "words"), "(issue 56)");
});

test("citesIssue: a repo key is cited only by its own (x#1)", () => {
  assert.equal(citesIssue("fix: a (x#1)", "x#1", "hash"), true);
  assert.equal(citesIssue("fix: a (x#1, slice 2)", "x#1", "hash"), true);
  assert.equal(citesIssue("fix: a (#1)", "x#1", "hash"), false);
  assert.equal(citesIssue("fix: a (y#1)", "x#1", "hash"), false);
  // #283: in its home repo (#1) cites x#1 too; (y#1) and (#2) still do not.
  assert.equal(citesIssue("fix: a (#1)", "x#1", "hash", { inHome: true }), true);
  assert.equal(citesIssue("fix: a (y#1)", "x#1", "hash", { inHome: true }), false);
  assert.equal(citesIssue("fix: a (#2)", "x#1", "hash", { inHome: true }), false);
  assert.equal(citesIssue("fix: a (z#10)", "z#1", "hash"), false);
});

test("a bare number and a plain (#1) read as today", () => {
  assert.equal(citesIssue("fix: a (#1)", "1", "hash"), true);
  assert.equal(citesIssue("fix: a (x#1)", "1", "hash"), false);
  assert.deepEqual(issueRefsIn("fix: (#1) (x#2) (y#3, #4)", "hash"), ["1", "4"]);
});

test("issueKeysIn: numbers and repo keys, each once, in order", () => {
  assert.deepEqual(issueKeysIn("fix: (#1) (x#2) (Y#3, #4) (x#2)", "hash"), [
    "1",
    "x#2",
    "y#3",
    "4",
  ]);
  assert.deepEqual(issueKeysIn("a (see x#2) (PR #9)", "hash"), []);
});
