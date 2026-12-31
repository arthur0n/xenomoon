// #159: the Publish chain runs its parts in order, stops at the first failure, skips a part
// already done, and takes its part names from the route of `ui/lib/stop-points.js`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ALREADY_DONE, chainFor, runChain } from "./publish-chain.js";
import { stopRoute } from "../../../lib/stop-points.js";

/** @typedef {import("./publish-chain.js").ChainPart} ChainPart */
/** @typedef {import("./publish-chain.js").PartResult} PartResult */
/** @typedef {import("../../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */

/**
 * A fake part that logs its run and answers `result`.
 * @param {string[]} log @param {string} name @param {PartResult | (() => PartResult)} result
 * @param {boolean} [done] @returns {ChainPart} */
function part(log, name, result, done) {
  return {
    name,
    ...(done === undefined ? {} : { done: async () => done }),
    run: async () => {
      log.push(name);
      return typeof result === "function" ? result() : result;
    },
  };
}

test("#345: the stop ends the chain as halted: no part starts after it, a refusal it caused is no block", async () => {
  const c = new AbortController();
  /** @type {string[]} */ const log = [];
  const stopAfter = part(log, "push", () => {
    c.abort();
    return { ok: true };
  });
  const r1 = await runChain([stopAfter, part(log, "pull-request", { ok: true })], {}, c.signal);
  assert.deepEqual(log, ["push"]);
  assert.equal(r1.failed?.kind, "halted");
  assert.equal(r1.failed?.part, "pull-request");

  const c2 = new AbortController();
  const refusedByStop = part([], "push", () => {
    c2.abort();
    return { blocked: "push-refused", text: "stopped" };
  });
  const r2 = await runChain([refusedByStop], {}, c2.signal);
  assert.equal(r2.failed?.kind, "halted");
  assert.equal(r2.failed?.code, "halted");
  const thrown = { name: "push", run: async () => { c2.abort(); throw new Error("stopped: push was not started"); } }; // prettier-ignore
  assert.equal((await runChain([thrown], {}, new AbortController().signal)).failed?.code, "crashed"); // prettier-ignore
  const c3 = new AbortController();
  const thrown3 = { name: "push", run: async () => { c3.abort(); throw new Error("stopped"); } }; // prettier-ignore
  assert.equal((await runChain([thrown3], {}, c3.signal)).failed?.kind, "halted");
});

const OK = /** @type {PartResult} */ ({ ok: true });

/** @param {WaysOfWorking["way"]} way @param {"ci" | "none"} [goLive] @returns {WaysOfWorking} */
const ways = (way, goLive = "ci") => ({
  way,
  main: "main",
  goLive,
  ...(way === "pr-into-develop" ? { develop: "develop" } : {}),
});

test("runChain runs every part in order and reports each as done", async () => {
  const log = /** @type {string[]} */ ([]);
  const r = await runChain([part(log, "a", OK), part(log, "b", OK), part(log, "c", OK)]);
  assert.deepEqual(log, ["a", "b", "c"]);
  assert.equal(r.ok, true);
  assert.equal(r.failed, null);
  assert.deepEqual(
    r.steps.map((s) => `${s.name}:${s.outcome}`),
    ["a:done", "b:done", "c:done"],
  );
});

test("runChain stops at a repair and names the part, kind and text", async () => {
  const log = /** @type {string[]} */ ([]);
  const r = await runChain([
    part(log, "a", OK),
    part(log, "review", { repair: true, text: "P1 finding in x.js" }),
    part(log, "merge", OK),
  ]);
  assert.deepEqual(log, ["a", "review"]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.failed, {
    part: "review",
    kind: "repair",
    code: null,
    text: "P1 finding in x.js",
  });
  assert.deepEqual(r.steps.at(-1), { name: "review", outcome: "failed" });
});

test("runChain (#189): a stopped part ends the chain as kind stopped and keeps its facts in the ctx", async () => {
  const log = /** @type {string[]} */ ([]);
  const review = { head: "a".repeat(40), mainPr: 9 };
  const r = await runChain([
    part(log, "review-main", { stopped: true, text: "P1 2", facts: { review } }),
    part(log, "merge-main", OK),
  ]);
  assert.deepEqual(log, ["review-main"]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.failed, { part: "review-main", kind: "stopped", code: null, text: "P1 2" });
  assert.deepEqual(r.ctx.review, review);
  assert.deepEqual(r.steps, [{ name: "review-main", outcome: "failed" }]);
});

test("runChain stops at a block and keeps its code and exact text", async () => {
  const log = /** @type {string[]} */ ([]);
  const r = await runChain([
    part(log, "merge", { blocked: "merge-refused", text: "STOP: no review receipt" }),
    part(log, "cleanup", OK),
  ]);
  assert.deepEqual(log, ["merge"]);
  assert.deepEqual(r.failed, {
    part: "merge",
    kind: "blocked",
    code: "merge-refused",
    text: "STOP: no review receipt",
  });
});

test("runChain turns a throwing part into a crashed block with the error text", async () => {
  const log = /** @type {string[]} */ ([]);
  const boom = () => {
    throw new Error("gh exploded");
  };
  const r = await runChain([part(log, "push", boom), part(log, "pr", OK)]);
  assert.deepEqual(log, ["push"]);
  assert.deepEqual(r.failed, {
    part: "push",
    kind: "blocked",
    code: "crashed",
    text: "gh exploded",
  });
});

test("runChain turns a throwing done check into a crashed block", async () => {
  const r = await runChain([
    {
      name: "push",
      done: () => {
        throw new Error("git refused");
      },
      run: () => OK,
    },
  ]);
  assert.equal(r.failed?.code, "crashed");
  assert.equal(r.failed?.text, "git refused");
});

test("runChain skips a part already done and still runs the later parts", async () => {
  const log = /** @type {string[]} */ ([]);
  const r = await runChain([
    part(log, "push", OK, true),
    part(log, "pull-request", OK, false),
    part(log, "merge", OK),
  ]);
  assert.deepEqual(log, ["pull-request", "merge"]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.steps[0], { name: "push", outcome: "skipped", note: ALREADY_DONE });
  assert.equal(r.steps[1]?.outcome, "done");
});

test("runChain merges a part's facts into the ctx of later parts and the result", async () => {
  /** @type {unknown[]} */
  const seen = [];
  const r = await runChain(
    [
      { name: "pull-request", run: () => ({ ok: true, facts: { pr: 42 } }) },
      {
        name: "merge",
        run: (ctx) => {
          seen.push(ctx.pr, ctx.issue);
          return { ok: true, facts: { head: "abc123" } };
        },
      },
    ],
    { issue: 7 },
  );
  assert.deepEqual(seen, [42, 7]);
  assert.deepEqual(r.ctx, { issue: 7, pr: 42, head: "abc123" });
});

test("chainFor push-to-main: push, deploy check and cleanup; no pull request, review or merge", () => {
  assert.deepEqual(chainFor(ways("push-to-main"), "live"), ["push", "deploy-check", "cleanup"]);
  assert.deepEqual(chainFor(ways("push-to-main", "none"), "push"), ["push", "cleanup"]);
});

test("chainFor pr-into-main go live: every part once", () => {
  assert.deepEqual(chainFor(ways("pr-into-main"), "live"), [
    "push",
    "pull-request",
    "review",
    "ci-wait",
    "merge",
    "deploy-check",
    "cleanup",
  ]);
  // Legacy "live" on a route without it reads as the route's last point: no deploy check.
  assert.deepEqual(
    chainFor(ways("pr-into-main", "none"), "live"),
    chainFor(ways("pr-into-main", "none"), "merged"),
  );
});

test("chainFor goLive ci (#201): How far at the landing point lands on main with no deploy check", () => {
  const base = ["push", "pull-request", "review", "ci-wait", "merge"];
  assert.deepEqual(chainFor(ways("pr-into-main"), "merged"), [...base, "cleanup"]);
  assert.deepEqual(chainFor(ways("push-to-main"), "push"), ["push", "cleanup"]);
  assert.deepEqual(chainFor(ways("pr-into-develop"), "merged-main"), [
    ...base,
    "pull-request-main",
    "review-main",
    "merge-main",
    "cleanup",
  ]);
});

test("chainFor pr-into-develop go live: two pull requests and two merges", () => {
  assert.deepEqual(chainFor(ways("pr-into-develop"), "live"), [
    "push",
    "pull-request",
    "review",
    "ci-wait",
    "merge",
    "pull-request-main",
    "review-main",
    "merge-main",
    "deploy-check",
    "cleanup",
  ]);
});

test("chainFor (#189): review-main is on the chain exactly when merge-main is, right before it", () => {
  for (const w of [ways("pr-into-develop"), ways("pr-into-main"), ways("push-to-main"), null]) {
    for (const id of [...stopRoute(w), "live", "unclear"]) {
      const names = chainFor(w, id);
      assert.equal(names.includes("review-main"), names.includes("merge-main"), `${w?.way} ${id}`);
      if (names.includes("merge-main"))
        assert.equal(names.indexOf("review-main") + 1, names.indexOf("merge-main"));
    }
  }
});

test("chainFor stops the list at How far", () => {
  assert.deepEqual(chainFor(ways("pr-into-main"), "push"), ["push"]);
  assert.deepEqual(chainFor(ways("pr-into-main"), "pr"), ["push", "pull-request"]);
  // develop way, merged: not on main yet, so no deploy check; cleanup still runs after the merge.
  assert.deepEqual(chainFor(ways("pr-into-develop"), "merged"), [
    "push",
    "pull-request",
    "review",
    "ci-wait",
    "merge",
    "cleanup",
  ]);
  assert.deepEqual(chainFor(ways("pr-into-develop"), "pr-main"), [
    "push",
    "pull-request",
    "review",
    "ci-wait",
    "merge",
    "pull-request-main",
    "cleanup",
  ]);
});

test("chainFor yields nothing below push, for an unknown How far, or a stop off the route", () => {
  assert.deepEqual(chainFor(ways("pr-into-main"), "commit"), []);
  assert.deepEqual(chainFor(ways("pr-into-main"), "no-commit"), []);
  assert.deepEqual(chainFor(ways("pr-into-main"), "unclear"), []);
  assert.deepEqual(chainFor(ways("push-to-main"), "merged"), []);
});

test("chainFor goLive ci (#201): the deploy check is on the chain at live and at no other stop, on every way", () => {
  for (const way of /** @type {const} */ (["push-to-main", "pr-into-main", "pr-into-develop"])) {
    const w = ways(way);
    for (const id of stopRoute(w)) {
      assert.equal(chainFor(w, id).includes("deploy-check"), id === "live", `${way} ${id}`);
    }
  }
});

test("chainFor goLive none (#201): a legacy live has no deploy check, on every way", () => {
  for (const way of /** @type {const} */ (["push-to-main", "pr-into-main", "pr-into-develop"])) {
    const w = ways(way, "none");
    assert.equal(chainFor(w, "live").includes("deploy-check"), false, way);
    assert.deepEqual(chainFor(w, "live"), chainFor(w, stopRoute(w).at(-1)), way);
  }
});

test("chainFor with no recorded way (#201): as before go live existed — the deploy check at the full route's last point, not before", () => {
  const all = ["push", "pull-request", "review", "ci-wait", "merge", "pull-request-main", "review-main", "merge-main", "deploy-check", "cleanup"]; // prettier-ignore
  assert.deepEqual(chainFor(null, "live"), all);
  assert.deepEqual(chainFor(null, "merged-main"), all);
  assert.equal(chainFor(null, "pr-main").includes("deploy-check"), false);
  assert.equal(chainFor(null, "merged").includes("deploy-check"), false);
});
