// `issueLanding` (#201): the commit an issue landed on main with, per way of working. gh is a fake
// keyed on its argv; no network. What `landingCommit` alone proves is in features/tasks/publish-check*.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { citingPr, issueLanding, mainCommitOf } from "./issue-landing.js";

const SHA = (/** @type {string} */ c) => c.repeat(40);
const MAIN_MERGE = SHA("a");
const DEV_MERGE = SHA("d");
const HEAD = SHA("h");
/** @type {Record<string, import("../../lib/ways-of-working.js").WaysOfWorking>} */
const WAYS = {
  push: { way: "push-to-main", main: "main", goLive: "ci" },
  main: { way: "pr-into-main", main: "main", goLive: "ci" },
  dev: { way: "pr-into-develop", main: "main", develop: "develop", goLive: "ci" },
};
const pr = (/** @type {object} */ o) => ({ number: 12, title: "Fix (#7)", body: "", state: "MERGED", baseRefName: "main", headRefName: "fix/7", headRefOid: SHA("f"), mergeCommit: { oid: MAIN_MERGE }, ...o }); // prettier-ignore

/** Fake gh. `prs`: the citing search; `promos`: develop → main PRs; `compare`: status by promotion head;
 * `commits`: main's commit page; `fail`: which read throws. @param {{ prs?: object[], promos?: object[], status?: string, commits?: object[], fail?: boolean }} o
 * @param {string[][]} [calls] */
const fake =
  (o, calls = []) =>
  (/** @type {string[]} */ a) => {
    calls.push(a);
    if (o.fail) throw new Error("gh: HTTP 502");
    if (a[0] === "pr" && a[1] === "list") return JSON.stringify(a.includes("--head") ? o.promos ?? [] : o.prs ?? []); // prettier-ignore
    if (a[0] === "api" && a[1]?.includes("/compare/")) return `${o.status ?? "ahead"}\n`;
    if (a[0] === "api" && a[1]?.includes("/commits?")) return JSON.stringify(o.commits ?? []);
    throw new Error(`unexpected gh ${a.join(" ")}`);
  };
const land = (
  /** @type {string} */ w,
  /** @type {object} */ o,
  /** @type {object} */ q = {},
  /** @type {string[][]} */ calls = [],
) =>
  // prettier-ignore
  issueLanding({ repo: "o/r", ways: /** @type {import("../../lib/ways-of-working.js").WaysOfWorking} */ (WAYS[w]), issue: "7", ...q }, fake(o, calls))?.sha ?? null;
const reads = (/** @type {string[][]} */ calls, /** @type {string} */ what) => calls.filter((c) => c.join(" ").includes(what)); // prettier-ignore

test("issueLanding push-to-main: the newest main commit whose subject cites (#N); a body mention or another issue is not it", () => {
  const commits = [
    { sha: SHA("1"), commit: { message: "docs: x\n\nsee (#7)" } },
    { sha: SHA("2"), commit: { message: "flow: y (#8)" } },
    { sha: MAIN_MERGE, commit: { message: "flow: fix (#7)" } },
    { sha: SHA("3"), commit: { message: "flow: older (#7)" } },
  ];
  assert.equal(land("push", { commits }), MAIN_MERGE);
});

test("issueLanding push-to-main: no main commit cites it → null, and no pull request or compare is read", () => {
  /** @type {string[][]} */ const calls = [];
  assert.equal(land("push", { commits: [{ sha: SHA("2"), commit: { message: "flow: y (#8)" } }] }, {}, calls), null); // prettier-ignore
  assert.deepEqual(reads(calls, "pr list").concat(reads(calls, "/compare/")), []);
});

test("issueLanding pr-into-main: the merged citing pull request's merge commit", () => {
  assert.equal(land("main", { prs: [pr({})] }), MAIN_MERGE);
});

test("issueLanding pr-into-main: an OPEN citing pull request has not landed → null, and no commit or compare is read", () => {
  /** @type {string[][]} */ const calls = [];
  assert.equal(land("main", { prs: [pr({ state: "OPEN" })] }, {}, calls), null);
  assert.deepEqual(reads(calls, "/commits").concat(reads(calls, "/compare/")), []);
});

test("issueLanding: a merged pull request or promotion read without its merge commit is no landing (null, not an empty sha)", () => {
  assert.equal(land("main", { prs: [pr({ mergeCommit: null })] }), null);
  const prs = [pr({ baseRefName: "develop", mergeCommit: { oid: DEV_MERGE } })];
  assert.equal(land("dev", { prs, promos: [{ number: 9, headRefOid: HEAD }] }), null);
});

test("issueLanding pr-into-develop: the develop → main promotion's merge commit, found by compare containment", () => {
  const prs = [pr({ baseRefName: "develop", mergeCommit: { oid: DEV_MERGE } })];
  const promos = [{ number: 9, headRefOid: HEAD, mergeCommit: { oid: MAIN_MERGE } }];
  /** @type {string[][]} */ const calls = [];
  assert.equal(land("dev", { prs, promos }, {}, calls), MAIN_MERGE);
  assert.ok(reads(calls, `/compare/${DEV_MERGE}...${HEAD}`).length, "the develop merge is the compare base"); // prettier-ignore
});

test("issueLanding pr-into-develop: merged into develop only (no promotion contains it) → null", () => {
  const prs = [pr({ baseRefName: "develop", mergeCommit: { oid: DEV_MERGE } })];
  const promos = [{ number: 9, headRefOid: HEAD, mergeCommit: { oid: MAIN_MERGE } }];
  assert.equal(land("dev", { prs, promos, status: "diverged" }), null);
  assert.equal(land("dev", { prs, promos: [] }), null);
});

test("issueLanding pr-into-develop: an OPEN pull request into develop → null, and no promotion is read", () => {
  /** @type {string[][]} */ const calls = [];
  const prs = [pr({ baseRefName: "develop", state: "OPEN" })];
  assert.equal(land("dev", { prs }, {}, calls), null);
  assert.deepEqual(reads(calls, "--head").concat(reads(calls, "/compare/")), []);
});

test("issueLanding citation style: `words` honours (issue N) and ignores (#N); `hash` the reverse", () => {
  const commits = [{ sha: MAIN_MERGE, commit: { message: "flow: fix (issue 7)" } }];
  assert.equal(land("push", { commits }, { form: "words" }), MAIN_MERGE);
  assert.equal(land("push", { commits }), null);
  const hash = [{ sha: MAIN_MERGE, commit: { message: "flow: fix (#7)" } }];
  assert.equal(land("push", { commits: hash }, { form: "words" }), null);
  const words = [pr({ title: "Fix (issue 7)" })];
  assert.equal(land("main", { prs: words }, { form: "words" }), MAIN_MERGE);
  assert.equal(land("main", { prs: words }), null);
});

test("issueLanding, landing on main (#234): (#N, slice K) and (#A, #N) land N in both forms; #23 does not land #234", () => {
  for (const [form, subject] of [["hash", "flow: fix (#7, slice 1)"], ["hash", "flow: fix (#147, #7)"], ["words", "flow: fix (issue 7, slice 1)"], ["words", "flow: fix (issue 147, issue 7)"]]) // prettier-ignore
    assert.equal(land("push", { commits: [{ sha: MAIN_MERGE, commit: { message: subject } }] }, { form }), MAIN_MERGE, subject); // prettier-ignore
  assert.equal(land("main", { prs: [pr({ title: "Fix (#7, slice 2)" })] }), MAIN_MERGE);
  const near = [{ sha: MAIN_MERGE, commit: { message: "flow: fix (#234)" } }];
  assert.equal(land("push", { commits: near }, { issue: "23" }), null);
});

test("#283: in repo x a (#7) pull request and main commit cite x#7; the newest of (#7) and (x#7) decides; in another repo (#7) does not", () => {
  const hashPr = pr({ number: 12, title: "Fix (#7)" });
  const keyPr = pr({ number: 13, title: "Fix (x#7)", mergeCommit: { oid: SHA("k") } });
  assert.equal(citingPr(fake({ prs: [hashPr] }), "acme/x", "x#7", "main", "hash", undefined, { inHome: true })?.number, 12); // prettier-ignore
  assert.equal(citingPr(fake({ prs: [hashPr, keyPr] }), "acme/x", "x#7", "main", "hash", undefined, { inHome: true })?.number, 13); // prettier-ignore
  assert.equal(citingPr(fake({ prs: [hashPr] }), "acme/y", "x#7", "main", "hash"), null);
  const commits = [{ sha: MAIN_MERGE, commit: { message: "flow: fix (#7)" } }];
  assert.equal(mainCommitOf(fake({ commits }), "acme/x", "main", "x#7", "hash", { inHome: true }), MAIN_MERGE); // prettier-ignore
  assert.equal(mainCommitOf(fake({ commits }), "acme/y", "main", "x#7", "hash"), null);
  const other = [{ sha: MAIN_MERGE, commit: { message: "flow: fix (y#7)" } }];
  assert.equal(mainCommitOf(fake({ commits: other }), "acme/x", "main", "x#7", "hash", { inHome: true }), null); // prettier-ignore
});

test("issueLanding: a gh failure is thrown under every way, never read as 'no landing'", () => {
  for (const w of /** @type {const} */ (["push", "main", "dev"]))
    assert.throws(() => land(w, { fail: true }), /HTTP 502/, w);
});
