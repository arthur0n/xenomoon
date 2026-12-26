// #265 slice 4: a repo key (`x#12`) is cited `(x#12)` / `x#12` wherever issuekit names the issue
// itself — the pull request's Refs list and its reader, the merge message, the board-move hint, the
// framework fix PR, the landing readers — and a branch `fix/x-12-…` gives its slug back. A bare
// number reads and prints as before.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { boardMoveLines, contractStops, issueName, mergeMessageArgs, prCitedIssues } from "./issuekit-plumb.js"; // prettier-ignore
import { citeIssue } from "./issuekit-framework.js";
import { citingPr, mainCommitOf } from "./issue-landing.js";
import { branchSlug } from "./issuekit-worktree.js";

const WS = realpathSync(mkdtempSync(path.join(tmpdir(), "ik-cites-keys-")));
after(() => {
  rmSync(WS, { recursive: true, force: true });
});
mkdirSync(path.join(WS, ".xenomoon"));
const XYZ = ["x", "y", "z"].map((n) => ({ name: n, path: n, remote: `git@github.com:acme/${n}.git` })); // prettier-ignore
writeFileSync(path.join(WS, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: XYZ })); // prettier-ignore

test("prCitedIssues reads a repo key in the title and in both Refs forms; numbers as before", () => {
  assert.deepEqual(prCitedIssues("Add (x#12)", "Refs x#12, #4 and y#9"), ["x#12", "4", "y#9"]);
  assert.deepEqual(prCitedIssues("Add (X#12)", "refs X#12"), ["x#12"]);
  assert.deepEqual(prCitedIssues("Add (issue 5)", "Refs (x#12), (issue 6)", "words"), ["5", "x#12", "6"]); // prettier-ignore
  assert.deepEqual(prCitedIssues("Add (#12)", "Refs #12"), ["12"]);
  assert.deepEqual(prCitedIssues("", "see x#12"), []);
});

test("issueName, the merge message and the board-move hint name a key as itself, quoted as an argument", () => {
  assert.equal(issueName("x#12"), "x#12");
  assert.equal(issueName("x#12", "words"), "(x#12)");
  assert.equal(issueName("12"), "#12");
  assert.equal(issueName("12", "words"), "(issue 12)");
  const args = mergeMessageArgs({ method: "squash", title: "Add", num: 7, issues: ["x#12", "4"], form: "hash" }); // prettier-ignore
  assert.deepEqual(args, ["--subject", "Add (PR #7)", "--body", "Refs x#12, #4"]);
  assert.deepEqual(prCitedIssues(args[1] ?? "", args[3] ?? ""), ["x#12", "4"]);
  const [keyed = "", bare = ""] = boardMoveLines(7, ["x#12", "4"]);
  assert.match(keyed, /^next: move issue x#12 on the board .*\{op:"next", issue:"x#12"\}.*\{op:"flow", issue:"x#12", to:/); // prettier-ignore
  assert.match(bare, /^next: move issue #4 on the board .*\{op:"next", issue:4\}/);
  const v = contractStops({ move: "merge", issues: [{ num: "x#12", readable: false, howFar: "none" }] }); // prettier-ignore
  assert.deepEqual(v.stops, ["could not read x#12, so the contract cannot be checked"]);
});

test("the framework fix PR cites a key (x#12) and a number (#12) as before", () => {
  assert.deepEqual(citeIssue("Fix", "body", "x#12"), { title: "Fix (x#12)", body: "body\n\nRefs x#12" }); // prettier-ignore
  assert.deepEqual(citeIssue("Fix", "body", 12), { title: "Fix (#12)", body: "body\n\nRefs #12" });
  assert.equal(citeIssue("Fix (x#12)", "b", "x#12").title, "Fix (x#12)");
});

test("the landing readers find the key's pull request and main commit, searching by its number", () => {
  /** @type {string[][]} */ const calls = [];
  const prs = [
    { number: 3, title: "Old (#12)", state: "MERGED", baseRefName: "main", mergeCommit: { oid: "c3" } }, // prettier-ignore
    { number: 4, title: "New (x#12)", state: "MERGED", baseRefName: "main", mergeCommit: { oid: "c4" } }, // prettier-ignore
  ];
  const gh = (/** @type {string[]} */ a) => {
    calls.push(a);
    return JSON.stringify(a[0] === "api" ? [{ sha: "s2", commit: { message: "fix: b (x#12)" } }, { sha: "s1", commit: { message: "fix: a (#12)" } }] : prs); // prettier-ignore
  };
  assert.equal(citingPr(gh, "acme/y", "x#12", "main", "hash")?.number, 4);
  assert.ok(calls[0]?.includes("12 in:title,body sort:created-desc"), JSON.stringify(calls[0]));
  assert.equal(citingPr(gh, "acme/y", "12", "main", "hash")?.number, 3);
  assert.equal(mainCommitOf(gh, "acme/y", "main", "x#12", "hash"), "s2");
  assert.equal(mainCommitOf(gh, "acme/y", "main", "12", "hash"), "s1");
});

test("branchSlug drops a keyed issue part (x-12-) with keys on, and N- as before", () => {
  assert.equal(branchSlug("fix/x-12-two-words", WS), "two-words");
  assert.equal(branchSlug("fix/12-two-words", WS), "two-words");
  assert.equal(branchSlug("12-two-words", WS), "two-words");
  assert.equal(branchSlug("fix/w-12-two-words", WS), "w-12-two-words");
});
