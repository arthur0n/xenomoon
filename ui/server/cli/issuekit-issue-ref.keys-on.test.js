// #265 slice 4, keys on (MULTI_REPO_KEYS): a bare number in a multi-repo project of three
// repos x, y, z (own lists) is read against the board first, and the key it finds runs end to end:
// enterVerbIssue → issueKeyOf → the commit's and the pull request's citation. A one-repo project
// reads no board.
import { test, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { issueKeyOf, setIssueHome } from "./issuekit-lib.js";
import { enterVerbIssue, verbIssue } from "./issuekit-issue-ref.js";
import { commitMessage } from "./issuekit-commit.js";
import { prCite, prCitedIssues } from "./issuekit-plumb.js";
import { asProjectServer } from "../core/gh-identity-test-support.js";

after(asProjectServer("acme-bot")); // the project server installed the block user (#140)

/** @typedef {import("../../lib/types.js").Task} Task */

const KEYS = realpathSync(mkdtempSync(path.join(tmpdir(), "ik-keys-on-")));
const ONE = realpathSync(mkdtempSync(path.join(tmpdir(), "ik-one-on-")));
after(() => {
  rmSync(KEYS, { recursive: true, force: true });
  rmSync(ONE, { recursive: true, force: true });
});
afterEach(() => {
  setIssueHome(null);
});
const ownLists = JSON.stringify({ github: { user: "acme-bot", commitEmail: "dev@example.invalid" } }); // prettier-ignore
for (const dir of [KEYS, ONE]) {
  mkdirSync(path.join(dir, ".xenomoon"));
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), ownLists);
}
const XYZ = ["x", "y", "z"].map((n) => ({ name: n, path: n, remote: `git@github.com:acme/${n}.git` })); // prettier-ignore
writeFileSync(path.join(KEYS, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: XYZ })); // prettier-ignore
for (const r of XYZ) mkdirSync(path.join(KEYS, r.name));
const Y = path.join(KEYS, "y");
const ON = { cwd: Y };

/** An open flow task of `key`. @param {string} key @returns {Task} */
const flow = (key) => ({
  id: `t-${key}`,
  title: `${key} · Build`,
  owner: "agent",
  status: "in_progress",
  created: "now",
  kind: "flow",
  flow: { issue: key, at: "build", triage: 0, fix: 0 },
});
/** Writes the board of `dir` with an open flow per key. @param {string} dir @param {string[]} keys */
const board = (dir, keys) => {
  writeFileSync(path.join(dir, ".xenomoon", "tasks.json"), JSON.stringify(keys.map(flow)));
};

test("in y, `12` with the open flow x#12 goes to x's list, and the commit and the PR cite (x#12)", () => {
  board(KEYS, ["x#12"]);
  const pos = ["12"];
  const found = enterVerbIssue("commit", pos, {}, ON);
  assert.deepEqual(found, { key: "x#12", number: "12", home: "acme/x" });
  assert.deepEqual(pos, ["12"]);
  assert.equal(issueKeyOf("12"), "x#12");
  assert.equal(commitMessage("fix: thing", issueKeyOf("12"), "hash", "acme/x"), "fix: thing (x#12)"); // prettier-ignore
  const cite = prCite("12", "hash");
  assert.deepEqual(cite, { title: "(x#12)", refs: "x#12" });
  assert.deepEqual(prCitedIssues(`Add thing ${cite.title}`, `Refs ${cite.refs} — deploy-gated`), ["x#12"]); // prettier-ignore
  assert.deepEqual(prCite("12", "words"), { title: "(x#12)", refs: "(x#12)" });
});

test("--issue 12 is read the same way", () => {
  board(KEYS, ["x#12"]);
  const flags = { issue: "12" };
  assert.equal(enterVerbIssue("push-check", [], flags, ON)?.home, "acme/x");
  assert.equal(flags.issue, "12");
  assert.equal(issueKeyOf("12"), "x#12");
});

test("an exact bare key on the board still wins: `12` stays the bare issue", () => {
  board(KEYS, ["12", "x#12"]);
  const pos = ["12"];
  assert.equal(enterVerbIssue("show", pos, {}, ON), null);
  assert.equal(issueKeyOf("12"), "12");
  assert.deepEqual(prCite("12", "hash"), { title: "(#12)", refs: "#12" });
});

test("two open flows with the number are refused, naming them", () => {
  board(KEYS, ["x#12", "y#12"]);
  assert.throws(() => enterVerbIssue("show", ["12"], {}, ON), /names 2 open flows \(x#12, y#12\)/); // prettier-ignore
});

// The one-repo check with the switch on (#265 slice 4): the board holds x#12, so a board read would
// turn `12` into x#12; none happens, the verb gets `12`, no home, the repo is the checkout's.
test("switch on, one-repo project: a bare number reads no board, no home, same repo", () => {
  board(ONE, ["x#12"]);
  for (const [verb, pos, flags] of /** @type {[string, string[], Record<string, string>][]} */ ([
    ["show", ["12"], {}],
    ["push-check", [], { issue: "12" }],
  ])) {
    // prettier-ignore
    assert.equal(enterVerbIssue(verb, pos, flags, { cwd: ONE }), null, verb);
    assert.equal(issueKeyOf("12"), "12");
    assert.deepEqual(prCite("12", "hash"), { title: "(#12)", refs: "#12" });
  }
  assert.deepEqual(verbIssue("12", {}, { cwd: ONE }), { key: "12", number: "12", home: null });
});
