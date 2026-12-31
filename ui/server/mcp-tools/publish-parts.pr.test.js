// The CI wait and a repair after a merge over fake runners: no gh, git or timers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CI_WAIT_MS, makeParts } from "./publish-parts.js";
import { runChain } from "../features/tasks/publish-chain.js";
import { BRANCH, HEAD, HELD_LABEL_READ, OLD, ctxOf, fail, fakeClock, fakeRun, never, ok, parts } from "./publish-parts.fixture.js"; // prettier-ignore

/** @typedef {import("./publish-parts.js").RunOut} RunOut */
const WATCH = "gh pr checks 7 --watch --fail-fast --interval 15";
/** @param {{ name: string, bucket: string, link?: string }[]} rows */
const checks = (rows) => ok(JSON.stringify(rows));

test("ci-wait: all checks passed is ok, one watcher process with the 20-minute limit", async () => {
  const { p, f } = parts([[WATCH, ok("✓ test")]]);
  assert.deepEqual(await p["ci-wait"].run(ctxOf({ pr: 7 })), { ok: true });
  assert.deepEqual(f.calls, [`${HELD_LABEL_READ} @/p-159`, `${WATCH} @/p-159`]);
  assert.deepEqual(f.limits, [undefined, CI_WAIT_MS]);
  assert.equal(CI_WAIT_MS, 20 * 60_000);
});

test("ci-wait: a failed check is repair naming the failed checks", async () => {
  const rows = [{ name: "unit", bucket: "fail", link: "https://x/1" }, { name: "lint", bucket: "pass" }]; // prettier-ignore
  const { p } = parts([[WATCH, fail("", "X unit")], ["gh pr checks 7 --json name,bucket,link", checks(rows)]]); // prettier-ignore
  assert.deepEqual(await p["ci-wait"].run(ctxOf({ pr: 7 })), { repair: true, text: "The checks of pull request #7 failed: unit (https://x/1)" }); // prettier-ignore
});

test("ci-wait: a cancelled check is blocked ci-cancelled; an unreadable list keeps the watcher's text", async () => {
  const cancelled = parts([[WATCH, fail("", "", 1)], ["gh pr checks 7 --json", checks([{ name: "e2e", bucket: "cancel" }])]]); // prettier-ignore
  assert.deepEqual(await cancelled.p["ci-wait"].run(ctxOf({ pr: 7 })), { blocked: "ci-cancelled", text: "A check of pull request #7 was cancelled: e2e" }); // prettier-ignore
  const unread = parts([
    [WATCH, fail("HTTP 502")],
    ["gh pr checks 7 --json", fail("HTTP 502")],
  ]);
  assert.deepEqual(await unread.p["ci-wait"].run(ctxOf({ pr: 7 })), { blocked: "ci-wait-refused", text: "HTTP 502" }); // prettier-ignore
});

test("ci-wait: the time limit is blocked ci-time-limit; the limit comes from deps", async () => {
  /** @type {RunOut} */ const stopped = { ...fail("stopped by SIGTERM"), timedOut: true };
  const { p, f } = parts([[WATCH, stopped]], { ciWaitMs: 5000 });
  assert.deepEqual(await p["ci-wait"].run(ctxOf({ pr: 7 })), { blocked: "ci-time-limit", text: "The checks of pull request #7 were still running after 5 s." }); // prettier-ignore
  assert.deepEqual(f.limits, [undefined, 5000]);
});

test("ci-wait: a pull request with no checks is ok, nothing more is read", async () => {
  const { p, f } = parts([[WATCH, fail(`no checks reported on the '${BRANCH}' branch`)]]);
  assert.deepEqual(await p["ci-wait"].run(ctxOf({ pr: 7 })), { ok: true });
  assert.equal(f.calls.length, 2, "the label read and the watcher");
});

test("repair after a merge (#189): push not done, a new pull request is opened, reviewed by its number and merged at the new head", async () => {
  const merged = { number: 7, headRefOid: OLD, state: "MERGED" };
  const both = ok(JSON.stringify([{ number: 8, headRefOid: HEAD, state: "OPEN" }, merged]));
  const f = fakeRun([
    ["git rev-parse", ok(HEAD)],
    ["git ls-remote", ok("")],
    ["issuekit security-review", ok("PASS")],
    ["issuekit push-check", ok(`publish with exactly this:\n  git push origin ${BRANCH}\n`)],
    ["git push", ok()],
    ["gh pr list --head", [ok(JSON.stringify([merged])), ok(JSON.stringify([merged])), both]],
    ["issuekit pr 159", ok("opened #8")],
    ["gh pr view 8 --json headRefOid,comments", ok(JSON.stringify({ headRefOid: HEAD, comments: [] }))], // prettier-ignore
    ["gh pr view 8 --json state", ok('{"state":"OPEN"}')],
    ["issuekit pr merge 8", ok("merged")],
  ]);
  /** @type {unknown[]} */ const reviewed = [];
  /** @param {{ pr?: number, head?: string }} input */
  const review = async (input) => (reviewed.push(input.pr), { posted: true, verdict: "pass", counts: null, head: HEAD, pr: input.pr, issue: "159", text: "", receipt: "" }); // prettier-ignore
  const t = fakeClock();
  const made = makeParts(/** @type {any} */ ({ run: f.run, review, waitForRunId: never, now: t.now, sleep: t.sleep })); // prettier-ignore
  const chain = /** @type {import("../features/tasks/publish-chain.js").ChainPart[]} */ ([made.push, made["pull-request"], made.review, made.merge]); // prettier-ignore
  const res = await runChain(chain, /** @type {any} */ (ctxOf({ treeHead: HEAD })));
  assert.equal(res.failed, null, JSON.stringify(res.failed));
  assert.ok(f.calls.includes(`git push origin ${BRANCH} @/p-159`), "the repair commit is pushed");
  assert.equal(f.calls.filter((c) => c.startsWith("issuekit pr 159 --head")).length, 1, "a new pull request is opened"); // prettier-ignore
  assert.deepEqual(reviewed, [8]);
  assert.ok(f.calls.includes(`issuekit pr merge 8 --when-green --expect-head ${HEAD} @/p-159`));
});

// #348: a pull request merged by hand at the chain's head is not judged by its checks.
const MERGED = "gh pr view 7 --json state,headRefOid,headRefName,baseRefName,isCrossRepository";
/** @param {string} state @param {string} [head] */
const view = (state, head = HEAD) => ok(JSON.stringify({ state, headRefOid: head }));
const RED = /** @type {[string, RunOut][]} */ ([[WATCH, fail("", "X pages")], ["gh pr checks 7 --json name,bucket,link", checks([{ name: "pages", bucket: "fail" }])]]); // prettier-ignore
const DONE_LINE = { ok: true, note: "pull request #7 is already merged at this commit; its checks do not count" }; // prettier-ignore

test("ci-wait (#348): merged at this commit → done with the line, asked first: no check is read", async () => {
  const { p, f } = parts([[MERGED, view("MERGED")], ...RED]);
  assert.deepEqual(await p["ci-wait"].run(ctxOf({ pr: 7, head: HEAD })), DONE_LINE);
  assert.deepEqual(f.calls, [`${MERGED} @/p-159`]);
});

test("ci-wait (#348): merged by hand while the checks ran, one red → done with the line, not Fix", async () => {
  const { p } = parts([[MERGED, [view("OPEN"), view("MERGED")]], ...RED]);
  assert.deepEqual(await p["ci-wait"].run(ctxOf({ pr: 7, head: HEAD })), DONE_LINE);
});

test("ci-wait (#348): still open with a red check → back to Fix, as today; merged at another commit too", async () => {
  const red = { repair: true, text: "The checks of pull request #7 failed: pages" };
  const open = parts([[MERGED, view("OPEN")], ...RED]);
  assert.deepEqual(await open.p["ci-wait"].run(ctxOf({ pr: 7, head: HEAD })), red);
  const other = parts([[MERGED, view("MERGED", OLD)], ...RED]);
  assert.deepEqual(await other.p["ci-wait"].run(ctxOf({ pr: 7, head: HEAD })), red);
});

test("merge (#348): merged at another commit stops, nothing merged; merged at this commit is done", async () => {
  const reviewed = ctxOf({ pr: 7, head: HEAD, reviewed: { head: HEAD, verdict: "pass" } });
  const other = parts([
    [MERGED, view("MERGED", OLD)],
    ["issuekit pr merge 7", ok("merged")],
  ]);
  assert.equal(await other.p.merge.done(reviewed), false);
  const r = await other.p.merge.run(reviewed);
  assert.equal(r.blocked, "merge-other-commit");
  assert.match(String(r.text), /^Pull request #7 was merged at commit bbbbbbbbbbbb, not at the reviewed commit aaaaaaaaaaaa/); // prettier-ignore
  assert.equal(
    other.f.calls.some((c) => c.startsWith("issuekit pr merge")),
    false,
  );
  assert.equal(await parts([[MERGED, view("MERGED")]]).p.merge.done(ctxOf({ pr: 7, head: HEAD })), true); // prettier-ignore
});

test("merge (#348): merged by hand at this commit between the done check and the turn → ok, nothing spawned, no merged fact", async () => {
  const reviewed = ctxOf({ pr: 7, head: HEAD, reviewed: { head: HEAD, verdict: "pass" } });
  const { p, f } = parts([[MERGED, [view("OPEN"), view("MERGED")]], ["issuekit pr merge 7", ok("merged")]]); // prettier-ignore
  assert.equal(await p.merge.done(reviewed), false);
  assert.deepEqual(await p.merge.run(reviewed), { ok: true });
  assert.equal(
    f.calls.some((c) => c.startsWith("issuekit pr merge")),
    false,
  );
});

test("merge (#162): a rejected verdict on the head passes the guard and merges with --expect-head; one of an old head does not", async () => {
  const OLDER = "b".repeat(40);
  const { p, f } = parts([["issuekit pr merge 7", ok("merged")]]);
  const stale = await p.merge.run(ctxOf({ pr: 7, head: HEAD, reviewed: /** @type {any} */ ({ head: OLDER, verdict: "rejected" }) })); // prettier-ignore
  assert.equal(stale.blocked, "merge-no-receipt");
  assert.deepEqual(f.calls, []);
  const now = await p.merge.run(ctxOf({ pr: 7, head: HEAD, reviewed: /** @type {any} */ ({ head: HEAD, verdict: "rejected" }) })); // prettier-ignore
  assert.equal(now.ok, true);
  assert.deepEqual(f.calls, [`${MERGED} @/p-159`, `issuekit pr merge 7 --when-green --expect-head ${HEAD} @/p-159`]); // prettier-ignore
});
