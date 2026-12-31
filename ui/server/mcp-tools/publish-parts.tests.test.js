// Publish starts the held tests after the review (#256), in the ci-wait part, over a fake runner
// and a fake clock: no gh, no timers, nothing created on GitHub.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HEAD,
  ctxOf,
  fail,
  fakeClock,
  fakeRun,
  never,
  ok,
  parts,
} from "./publish-parts.fixture.js";
import { makeParts } from "./publish-parts.js";
import { TESTS_START_MS, TESTS_POLL_MS } from "./publish-parts.tests.js";

/** @typedef {import("./publish-parts.js").RunOut} RunOut */
const REPO = "o/alpha-app";
const LABEL = `gh api repos/${REPO}/labels/run-tests`;
const RUNS = `gh run list -R ${REPO} --commit ${HEAD} --event pull_request`;
const VIEW = "gh pr view 7 --json labels,mergeable";
const ADD = "gh pr edit 7 --add-label run-tests";
const REMOVE = "gh pr edit 7 --remove-label run-tests";
const WATCH = "gh pr checks 7 --watch --fail-fast --interval 15";
/** The read "merged at this commit?" (#348), first and after an end that is not ok. */
const MERGED = "gh pr view 7 --json state,headRefOid,headRefName,baseRefName,isCrossRepository";
const OPEN_VIEW = ok(JSON.stringify({ state: "OPEN", headRefOid: HEAD }));
const NO_RUN = ok("[]");
const A_RUN = ok(JSON.stringify([{ databaseId: 55, displayTitle: "run-tests", name: "ci", status: "in_progress" }])); // prettier-ignore
const RUN_VIEW = /** @type {[string, RunOut]} */ ([`gh run view 55 -R ${REPO}`, ok(JSON.stringify({ status: "in_progress", jobs: [] }))]); // prettier-ignore
/** @param {unknown[]} labels @param {string} [mergeable] */
const prView = (labels, mergeable = "MERGEABLE") => ok(JSON.stringify({ labels, mergeable }));
/** The ci-wait ctx after a passed review of HEAD. */
const reviewed = () => ctxOf({ pr: 7, repo: REPO, head: HEAD, reviewed: { head: HEAD, verdict: "pass" } }); // prettier-ignore

/** ci-wait over `rules` and a fake clock. @param {[string, RunOut | RunOut[]][]} rules */
function ciWait(rules) {
  const clock = fakeClock();
  const { p, f } = parts(rules, { now: clock.now, sleep: clock.sleep });
  const keys = () => f.calls.map((c) => c.replace(/ @\S+$/, ""));
  return { run: () => p["ci-wait"].run(reviewed()), f, keys, sleeps: clock.c.sleeps };
}

test("ci-wait (#256): a repo without the label run-tests → no label put on, no run read, no wait", async () => {
  const c = ciWait([
    [LABEL, fail("gh: Not Found (HTTP 404)")],
    [WATCH, ok()],
  ]);
  assert.deepEqual(await c.run(), { ok: true });
  assert.deepEqual(c.keys(), [MERGED, LABEL, `${WATCH}`]);
  assert.deepEqual(c.sleeps, []);
});

test("ci-wait (#256): held, no run yet → the label goes on, the wait ends when the run started, then the checks are watched", async () => {
  const c = ciWait([[LABEL, ok("{}")], [RUNS, [NO_RUN, NO_RUN, A_RUN]], RUN_VIEW, [VIEW, prView([])], [ADD, ok()], [WATCH, ok()]]); // prettier-ignore
  assert.deepEqual(await c.run(), { ok: true });
  const k = c.keys();
  assert.equal(k.filter((x) => x.startsWith("gh pr edit")).length, 1);
  assert.ok(k.indexOf(ADD) < k.indexOf(WATCH));
  assert.deepEqual(c.sleeps, [TESTS_POLL_MS, TESTS_POLL_MS]);
});

test("ci-wait (#256): held, the pull request has the label but no run on the reviewed commit → label off, then on", async () => {
  const c = ciWait([[LABEL, ok("{}")], [RUNS, [NO_RUN, A_RUN]], RUN_VIEW, [VIEW, prView([{ name: "run-tests" }])], [REMOVE, ok()], [ADD, ok()], [WATCH, ok()]]); // prettier-ignore
  assert.deepEqual(await c.run(), { ok: true });
  assert.deepEqual(
    c.keys().filter((x) => x.startsWith("gh pr edit")),
    [REMOVE, ADD],
  );
});

test("ci-wait (#345 C2): a stop while the label is taken off → it is not put back (that would start a run), the answer names the command", async () => {
  const ac = new AbortController();
  const f = fakeRun([[MERGED, OPEN_VIEW], [LABEL, ok("{}")], [RUNS, NO_RUN], [VIEW, prView([{ name: "run-tests" }])], [REMOVE, ok()], [ADD, ok()], [WATCH, ok()]]); // prettier-ignore
  /** @type {import("./publish-parts.io.js").Run} */
  const run = async (cmd, args, opts) => {
    const out = await f.run(cmd, args, opts);
    if (args.join(" ") === REMOVE.slice(3)) ac.abort();
    return out;
  };
  const p = makeParts({ run, review: never, waitForRunId: never, signal: ac.signal });
  const r = /** @type {{ blocked?: string, text?: string }} */ (await p["ci-wait"]?.run(/** @type {any} */ (reviewed()))); // prettier-ignore
  assert.equal(r.blocked, "stopped");
  assert.match(String(r.text), /no test run was started; the label is now off the pull request\. Put it back with /); // prettier-ignore
  assert.equal(
    f.calls.some((c) => c.startsWith(ADD)),
    false,
  );
});

test("ci-wait (#256): held, a run already started on the reviewed commit → no label change, the checks are watched", async () => {
  const c = ciWait([[LABEL, ok("{}")], [RUNS, A_RUN], RUN_VIEW, [WATCH, ok()]]);
  assert.deepEqual(await c.run(), { ok: true });
  assert.equal(c.keys().some((x) => x.startsWith("gh pr edit") || x.startsWith(VIEW)), false); // prettier-ignore
});

test("ci-wait (#256): held, a conflicting pull request → no label, back to Fix with the resolve command", async () => {
  const c = ciWait([[LABEL, ok("{}")], [RUNS, NO_RUN], [VIEW, prView([], "CONFLICTING")], [WATCH, ok()]]); // prettier-ignore
  const r = await c.run();
  assert.equal(r.repair, true);
  assert.match(String(r.text), /^Pull request #7 conflicts[^\n]*Run `issuekit pr update 7 --resolve`/); // prettier-ignore
  assert.equal(
    c.keys().some((x) => x.startsWith("gh pr edit") || x.startsWith(WATCH)),
    false,
  );
});

test("ci-wait (#256): the label unreadable → blocked tests-not-started naming the command, nothing put on or watched", async () => {
  const c = ciWait([
    [LABEL, fail("HTTP 502: Bad Gateway")],
    [WATCH, ok()],
  ]);
  const r = await c.run();
  assert.equal(r.blocked, "tests-not-started");
  assert.match(String(r.text), /HTTP 502[\s\S]*`gh pr edit 7 --add-label run-tests`/);
  assert.deepEqual(c.keys(), [MERGED, LABEL, MERGED]);
});

test("ci-wait (#348): the held tests not started, the pull request merged by hand at this commit meanwhile → done with the line", async () => {
  const merged = ok(JSON.stringify({ state: "MERGED", headRefOid: HEAD }));
  const c = ciWait([
    [MERGED, [OPEN_VIEW, merged]],
    [LABEL, fail("HTTP 502: Bad Gateway")],
  ]);
  assert.deepEqual(await c.run(), { ok: true, note: "pull request #7 is already merged at this commit; its checks do not count" }); // prettier-ignore
  assert.deepEqual(c.keys(), [MERGED, LABEL, MERGED]);
});

test("ci-wait (#256): no run within 5 minutes after the label → blocked tests-not-started, the checks not watched", async () => {
  const c = ciWait([[LABEL, ok("{}")], [RUNS, NO_RUN], [VIEW, prView([])], [ADD, ok()], [WATCH, ok()]]); // prettier-ignore
  const r = await c.run();
  assert.equal(r.blocked, "tests-not-started");
  assert.match(String(r.text), /No run-tests run started on aaaaaaaaaaaa of pull request #7 within 300 s/); // prettier-ignore
  assert.equal(
    c.sleeps.reduce((a, b) => a + b, 0),
    TESTS_START_MS,
  );
  assert.equal(c.keys().includes(WATCH), false);
});

test("ci-wait (#256): the label not put on → blocked tests-not-started", async () => {
  const c = ciWait([[LABEL, ok("{}")], [RUNS, NO_RUN], [VIEW, prView([])], [ADD, fail("HTTP 403")]]); // prettier-ignore
  assert.deepEqual(await c.run(), { blocked: "tests-not-started", text: "The label run-tests could not be put on pull request #7: HTTP 403" }); // prettier-ignore
});

test("ci-wait (#256): label taken off, the add fails once → tried once more, put back, the wait goes on", async () => {
  const c = ciWait([[LABEL, ok("{}")], [RUNS, [NO_RUN, A_RUN]], RUN_VIEW, [VIEW, prView([{ name: "run-tests" }])], [REMOVE, ok()], [ADD, [fail("HTTP 502"), ok()]], [WATCH, ok()]]); // prettier-ignore
  assert.deepEqual(await c.run(), { ok: true });
  assert.deepEqual(
    c.keys().filter((x) => x.startsWith("gh pr edit")),
    [REMOVE, ADD, ADD],
  );
});

test("ci-wait (#256): label taken off, the add fails twice → blocked, saying the label is now off and naming the command", async () => {
  const c = ciWait([[LABEL, ok("{}")], [RUNS, NO_RUN], [VIEW, prView([{ name: "run-tests" }])], [REMOVE, ok()], [ADD, [fail("HTTP 502"), fail("HTTP 502")]], [WATCH, ok()]]); // prettier-ignore
  const r = await c.run();
  assert.equal(r.blocked, "tests-not-started");
  assert.match(String(r.text), /the label is now off the pull request\. Put it back with `gh pr edit 7 --add-label run-tests`/); // prettier-ignore
  assert.equal(c.keys().includes(WATCH), false);
});

test("ci-wait (#256): held, the run's job failed → back to Fix naming it", async () => {
  const rows = ok(JSON.stringify([{ name: "run-tests / unit", bucket: "fail" }]));
  const c = ciWait([[LABEL, ok("{}")], [RUNS, A_RUN], RUN_VIEW, [WATCH, fail("", "X unit")], ["gh pr checks 7 --json", rows]]); // prettier-ignore
  assert.deepEqual(await c.run(), { repair: true, text: "The checks of pull request #7 failed: run-tests / unit" }); // prettier-ignore
});

test("tests-not-started is retryable", async () => {
  const { RETRYABLE } = await import("./publish-tool.js");
  assert.equal(RETRYABLE.has("tests-not-started"), true);
});
