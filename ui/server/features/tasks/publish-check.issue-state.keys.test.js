// #265 slice 4: inside the tasks feature a repo key `x#12` is read at its home, never at the default
// issues repo: the state read (issueStateOf, through it earlyClose), the adopt pick's write
// (adoptWrite) and the How far stop (issueStop reads the answer kept with the home). Test repos x, y,
// z of owner acme in a workspace; gh is injected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { issueStateOf, issuesReader } from "./publish-check.js";
import { doneExit } from "./tasks-store.reopen.js";
import { earlyClose } from "./tasks-store.early.js";
import { adoptWrite } from "./tasks-store.wait.adopt.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

const WS = realpathSync(testTempDir("pc-keys-"));
mkdirSync(path.join(WS, ".xenomoon"));
const XYZ = ["x", "y", "z"].map((n) => ({ name: n, path: n, remote: `git@github.com:acme/${n}.git` })); // prettier-ignore
writeFileSync(path.join(WS, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: XYZ })); // prettier-ignore
for (const r of XYZ) mkdirSync(path.join(WS, r.name));

/** A gh that records its calls and answers `answer`. @param {object} answer */
function ghOf(answer) {
  /** @type {string[][]} */ const calls = [];
  const gh = (/** @type {string[]} */ a) => (calls.push(a), JSON.stringify(answer));
  return { gh, calls, repo: () => "acme/issues" };
}

/** An open flow task of `issue` with `flow`. @param {string} issue @param {object} flow @returns {Task} */
const flowTask = (issue, flow) =>
  /** @type {Task} */ ({ id: "t1", title: issue, owner: "agent", status: "in_progress", kind: "flow", created: "now", flow: { issue, triage: 0, fix: 0, ...flow } }); // prettier-ignore

test("issueStateOf reads x#12 at its home acme/x by its number; a bare number at the issues repo", () => {
  const d = ghOf({ state: "OPEN" });
  assert.deepEqual(issueStateOf("x#12", WS, d), { repo: "acme/x", state: "OPEN" });
  assert.deepEqual(d.calls[0]?.slice(0, 4), ["issue", "view", "12", "-R"]);
  assert.equal(d.calls[0]?.[4], "acme/x");
  assert.throws(() => issueStateOf("w#12", WS, d), /w#12 names a repo with no GitHub issue list/);
});

test("earlyClose of x#12 reads its state at acme/x: CLOSED there lets it go to Done", () => {
  const d = ghOf({ state: "CLOSED" });
  const list = [flowTask("x#12", { at: "screening" })];
  const r = earlyClose(list, { issue: "x#12", to: "done" }, WS, d);
  assert.equal(r && "error" in r, false);
  assert.equal(d.calls[0]?.[4], "acme/x");
});

test("issuesReader of x#12 reads at acme/x with number 12, even where the parent has no remote; a bare number stops (#283)", () => {
  const d = ghOf({});
  assert.deepEqual({ ...issuesReader(WS, { gh: d.gh }, "x#12"), gh: null }, { repo: "acme/x", number: "12", gh: null }); // prettier-ignore
  const none = "the home repo of #84 is not known; give it with repo on op flow";
  assert.throws(() => issuesReader(WS, d, 84), { message: none });
  assert.throws(() => issueStateOf(84, WS, d), { message: none });
  assert.deepEqual(d.calls, []);
});

test("Done's exit of x#12 reads its proof comments on acme/x, issue 12", () => {
  const d = ghOf([]);
  const done = { ...flowTask("x#12", { at: "done" }), status: /** @type {const} */ ("done") };
  const r = doneExit([done], { issue: "x#12", to: "proof-failed" }, "now", /** @type {any} */ ({}), WS, { gh: d.gh }); // prettier-ignore
  assert.match(String(r?.error), /the issue has none/);
  assert.deepEqual(d.calls, [["api", "repos/acme/x/issues/12/comments", "--paginate", "--slurp"]]);
});

test("adoptWrite writes How far into x#12 at acme/x, and keeps the board answer with that home", () => {
  const d = ghOf({ state: "OPEN", body: "Body" });
  const ask = { target: "main", prs: [], stops: ["push"], said: "push" };
  const list = [flowTask("x#12", { at: "waiting-owner", from: "build", adoptAsk: ask })];
  const r = adoptWrite(list, "x#12", "now", WS, d);
  assert.equal("error" in r, false, "error" in r ? r.error : "");
  const edit = d.calls.find((a) => a[1] === "edit") ?? [];
  assert.deepEqual(edit.slice(0, 5), ["issue", "edit", "12", "-R", "acme/x"]);
  const answer = "list" in r ? r.list.at(-1) : undefined;
  assert.equal(answer?.repo, "acme/x");
  assert.equal(answer?.issue, "x#12");
  assert.equal(answer?.title, "How far for x#12?");
});
