// The CI wait and the develop → main pair over fake runners: no gh, git or timers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CI_WAIT_MS } from "./publish-parts.js";
import { conflictBlocker } from "../cli/issuekit-plumb.js";
import { BRANCH, HEAD, ctxOf, fail, ok, parts, prRow } from "./publish-parts.fixture.js";

/** @typedef {import("./publish-parts.js").RunOut} RunOut */
const WATCH = "gh pr checks 7 --watch --fail-fast --interval 15";
/** @param {{ name: string, bucket: string, link?: string }[]} rows */
const checks = (rows) => ok(JSON.stringify(rows));
const DEVELOP = /** @type {const} */ ({ way: "pr-into-develop", main: "main", develop: "develop", goLive: "ci" }); // prettier-ignore

test("ci-wait: all checks passed is ok, one watcher process with the 20-minute limit", async () => {
  const { p, f } = parts([[WATCH, ok("✓ test")]]);
  assert.deepEqual(await p["ci-wait"].run(ctxOf({ pr: 7 })), { ok: true });
  assert.deepEqual(f.calls, [`${WATCH} @/p-159`]);
  assert.deepEqual(f.limits, [CI_WAIT_MS]);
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
  assert.deepEqual(f.limits, [5000]);
});

test("ci-wait: a pull request with no checks is ok, nothing more is read", async () => {
  const { p, f } = parts([[WATCH, fail(`no checks reported on the '${BRANCH}' branch`)]]);
  assert.deepEqual(await p["ci-wait"].run(ctxOf({ pr: 7 })), { ok: true });
  assert.equal(f.calls.length, 1);
});

test("pull-request-main: runs issuekit pr --base main --head develop in the main checkout", async () => {
  const { p, f } = parts([["issuekit pr 159", ok("https://x/pull/9")], ["gh pr list --head develop --base main", prRow("OPEN", HEAD, 9)]]); // prettier-ignore
  assert.deepEqual(await p["pull-request-main"].run(ctxOf({ ways: DEVELOP })), { ok: true, facts: { mainPr: 9 } }); // prettier-ignore
  assert.equal(f.calls[0], "issuekit pr 159 --base main --head develop @/p");
  const refused = await parts([["issuekit pr 159", fail("STOP ✗ — no pull request opened")]]).p["pull-request-main"].run(ctxOf({ ways: DEVELOP })); // prettier-ignore
  assert.deepEqual(refused, { blocked: "pull-request-main-refused", text: "STOP ✗ — no pull request opened" }); // prettier-ignore
});

test("pull-request-main: done with an open develop → main pull request, or nothing ahead of main", async () => {
  const ctx = ctxOf({ ways: DEVELOP });
  assert.equal(await parts([["gh pr list", prRow("OPEN", HEAD, 9)]]).p["pull-request-main"].done(ctx), true); // prettier-ignore
  assert.equal(ctx.mainPr, 9);
  const compare = "gh api repos/{owner}/{repo}/compare/main...develop";
  assert.equal(await parts([["gh pr list", prRow("MERGED", HEAD, 8)], [compare, ok("0")]]).p["pull-request-main"].done(ctxOf({ ways: DEVELOP })), true); // prettier-ignore
  assert.equal(await parts([["gh pr list", ok("[]")], [compare, ok("2")]]).p["pull-request-main"].done(ctxOf({ ways: DEVELOP })), false); // prettier-ignore
});

test("merge-main: watches the checks, then issuekit pr merge --when-green in the main checkout; a red check merges nothing", async () => {
  const ctx = ctxOf({ ways: DEVELOP, mainPr: 9 });
  const good = parts([["gh pr checks 9 --watch", ok()], ["issuekit pr merge", ok("merged ✓ PR #9")]]); // prettier-ignore
  assert.deepEqual(await good.p["merge-main"].run(ctx), { ok: true });
  assert.deepEqual(good.f.calls, ["gh pr checks 9 --watch --fail-fast --interval 15 @/p", "issuekit pr merge 9 --when-green @/p"]); // prettier-ignore
  const red = parts([["gh pr checks 9 --watch", fail("")], ["gh pr checks 9 --json", checks([{ name: "unit", bucket: "fail" }])]]); // prettier-ignore
  assert.equal((await red.p["merge-main"].run(ctx)).repair, true);
  assert.equal(red.f.calls.filter((c) => c.startsWith("issuekit")).length, 0);
});

test("merge-main (#201): a conflicting develop → main pull request is repair naming its resolve command; another refusal stays merge-main-refused", async () => {
  const ctx = ctxOf({ ways: DEVELOP, mainPr: 9 });
  const merge = (/** @type {string} */ stderr) => parts([["gh pr checks 9 --watch", ok()], ["issuekit pr merge", fail(stderr)]]).p["merge-main"].run(ctx); // prettier-ignore
  const r = await merge(`not green ✗ PR #9 — NOT merged:\n  ${conflictBlocker(9)}`);
  assert.equal("blocked" in r, false);
  assert.ok("repair" in r && r.repair === true);
  assert.match(String(r.text), /^Pull request #9 conflicts[^\n]*Run `issuekit pr update 9 --resolve`[^\n]*then call publish again\./); // prettier-ignore
  assert.deepEqual(await merge("not green ✗ PR #9 — NOT merged:\n  ci: FAILURE"), { blocked: "merge-main-refused", text: "not green ✗ PR #9 — NOT merged:\n  ci: FAILURE" }); // prettier-ignore
});

test("merge-main (#201): the blocker line names the pull request; a blocker on stdout only is no conflict", async () => {
  const ctx = ctxOf({ ways: DEVELOP, mainPr: 9 });
  const run = (/** @type {import("./publish-parts.js").RunOut} */ out) => parts([["gh pr checks 9 --watch", ok()], ["issuekit pr merge", out]]).p["merge-main"].run(ctx); // prettier-ignore
  const r = await run(fail(`not green ✗ PR #9 — NOT merged:\n  ${conflictBlocker(9)}`));
  assert.match(String("repair" in r && r.text), /^Pull request #9 conflicts[^\n]*so nothing was merged\. Run `issuekit pr update 9 --resolve`/); // prettier-ignore
  const plain = "not green ✗ PR #9 — NOT merged:\n  ci: FAILURE";
  assert.deepEqual(await run(fail(plain, `  ${conflictBlocker(9)}`)), { blocked: "merge-main-refused", text: plain }); // prettier-ignore
});

test("merge-main: no develop → main pull request is blocked; done only when merged or landed", async () => {
  const { p, f } = parts([]);
  const r = await p["merge-main"].run(ctxOf({ ways: DEVELOP }));
  assert.equal(r.blocked, "merge-main-no-pull-request");
  assert.deepEqual(f.calls, []);
  assert.equal(await parts([["gh pr view 9", ok('{"state":"MERGED"}')]]).p["merge-main"].done(ctxOf({ ways: DEVELOP, mainPr: 9 })), true); // prettier-ignore
  assert.equal(await parts([["gh pr view 9", ok('{"state":"OPEN"}')], ["gh api", ok("1")]]).p["merge-main"].done(ctxOf({ ways: DEVELOP, mainPr: 9 })), false); // prettier-ignore
});

test("merge (#162): a rejected verdict on the head passes the guard and merges with --expect-head; one of an old head does not", async () => {
  const OLDER = "b".repeat(40);
  const { p, f } = parts([["issuekit pr merge 7", ok("merged")]]);
  const stale = await p.merge.run(ctxOf({ pr: 7, head: HEAD, reviewed: /** @type {any} */ ({ head: OLDER, verdict: "rejected" }) })); // prettier-ignore
  assert.equal(stale.blocked, "merge-no-receipt");
  assert.deepEqual(f.calls, []);
  const now = await p.merge.run(ctxOf({ pr: 7, head: HEAD, reviewed: /** @type {any} */ ({ head: HEAD, verdict: "rejected" }) })); // prettier-ignore
  assert.deepEqual(now, { ok: true });
  assert.deepEqual(f.calls, [`issuekit pr merge 7 --when-green --expect-head ${HEAD} @/p-159`]);
});
