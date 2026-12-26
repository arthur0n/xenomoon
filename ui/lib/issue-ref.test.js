// The issue reference (#265): reading `12`, `#12`, `x#12`, its label, and resolveIssue against
// the board (board first, exact key wins, two flows refused, repo keys behind one switch).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MULTI_REPO_KEYS, issueLabel, parseIssueRef, resolveIssue } from "./issue-ref.js";

/** @typedef {import("./types.js").Task} Task */

/** An open flow task of `key` at Design. @param {string} id @param {string} key @returns {Task} */
const flow = (id, key) => ({
  id,
  title: `${key} · Design`,
  owner: "agent",
  status: "in_progress",
  created: "now",
  kind: "flow",
  flow: { issue: key, at: "design", triage: 0, fix: 0 },
});
const REPOS = ["x", "y", "z"];

test("parseIssueRef: a number, #N and x#N give their key; anything else is none", () => {
  assert.deepEqual(parseIssueRef(12), { repo: null, number: "12", key: "12" });
  assert.deepEqual(parseIssueRef(" #012 "), { repo: null, number: "12", key: "12" });
  assert.deepEqual(parseIssueRef("X#012"), { repo: "x", number: "12", key: "x#12" });
  for (const bad of ["", "abc", "#", "x#", "x#1a", "a b#1", "##1", "-1", null, undefined])
    assert.equal(parseIssueRef(bad), null, String(bad));
});

test("parseIssueRef: 0 and a number past a safe integer are none, so Number() never names another issue", () => {
  for (const bad of [
    "9007199254740993",
    "#9007199254740992",
    "x#9007199254740993",
    "0",
    "#000",
    "x#0",
  ])
    assert.equal(parseIssueRef(bad), null, bad);
  assert.equal(parseIssueRef("9007199254740991")?.key, "9007199254740991");
  assert.equal(parseIssueRef("#0009007199254740991")?.key, "9007199254740991");
  const r = resolveIssue("9007199254740993", { board: [] });
  assert.equal(!r.ok && r.reason, "not-an-issue");
});

test("issueLabel: x#12 for a repo key, #12 otherwise", () => {
  assert.equal(issueLabel("x#12"), "x#12");
  assert.equal(issueLabel("12"), "#12");
  assert.equal(issueLabel(12), "#12");
  assert.equal(issueLabel("abc"), "#abc");
});

test("the switch is off in this slice: x#N is refused even in a multi-repo project", () => {
  assert.equal(MULTI_REPO_KEYS, false);
  const r = resolveIssue("x#1", { board: [], repos: REPOS });
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.reason, "keys-off");
  assert.match(!r.ok ? r.error : "", /^issue "x#1" names a repo.*Send the number alone \(1\)/);
});

test("resolveIssue, bare N: none on the board is the bare key; an open bare flow is found", () => {
  assert.deepEqual(resolveIssue("#7", { board: [] }), { ok: true, key: "7" });
  const t = flow("t1", "7");
  assert.deepEqual(resolveIssue(7, { board: [t] }), { ok: true, key: "7", task: t });
});

test("resolveIssue, bare N: the exact key wins over a repo-keyed flow of the same number", () => {
  const bare = flow("t1", "12");
  const board = [flow("t2", "x#12"), bare, flow("t3", "y#12")];
  assert.deepEqual(resolveIssue("12", { board }), { ok: true, key: "12", task: bare });
});

test("resolveIssue, bare N: two open flows with N are refused, naming both", () => {
  const board = [flow("t1", "x#12"), flow("t2", "y#12"), flow("t3", "x#13")];
  const r = resolveIssue(12, { board, repos: REPOS, keysOn: true });
  assert.equal(!r.ok && r.reason, "ambiguous");
  assert.equal(
    !r.ok && r.error,
    "issue #12 names 2 open flows (x#12, y#12). Send the one meant, e.g. x#12.",
  );
  assert.equal(resolveIssue(12, { board }).ok, false); // also with the switch off
});

test("resolveIssue, bare N: one repo-keyed flow with N is found with keys on, refused with keys off", () => {
  const t = flow("t1", "y#12");
  const board = [t, { ...flow("t2", "x#12"), status: /** @type {const} */ ("done") }];
  assert.deepEqual(resolveIssue("12", { board, repos: REPOS, keysOn: true }), {
    ok: true,
    key: "y#12",
    task: t,
  });
  const off = resolveIssue("12", { board, repos: REPOS });
  assert.equal(!off.ok && off.reason, "keys-off");
  assert.match(!off.ok ? off.error : "", /open on the board as y#12/);
});

test("resolveIssue, x#N with keys on: taken as it is in a multi-repo project, refused outside one", () => {
  const t = flow("t1", "x#12");
  const on = { board: [t, flow("t2", "12")], repos: REPOS, keysOn: true };
  assert.deepEqual(resolveIssue("x#12", on), { ok: true, key: "x#12", task: t });
  assert.deepEqual(resolveIssue("z#4", on), { ok: true, key: "z#4" });
  const one = resolveIssue("x#12", { board: [], repos: ["x"], keysOn: true });
  assert.equal(!one.ok && one.reason, "not-multi-repo");
  const none = resolveIssue("x#12", { board: [], keysOn: true });
  assert.equal(!none.ok && none.reason, "not-multi-repo");
  const other = resolveIssue("w#12", on);
  assert.match(!other.ok ? other.error : "", /repo "w", which is not one of this project's repos \(x, y, z\)/); // prettier-ignore
});

test("resolveIssue: no number is refused", () => {
  const r = resolveIssue("abc", { board: [] });
  assert.equal(!r.ok && r.reason, "not-an-issue");
});
