// The Publish check per stop point (#151): what publishReady expects at each stop of the
// project's route, the legacy values read as stops, and what gatherPublishFacts reads per stop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { publishReady, publishStop, gatherPublishFacts } from "./publish-check.js";

const DEV_MERGE = "d".repeat(40);
const MAIN_MERGE = "m".repeat(40);

/** @typedef {import("./publish-check.js").PublishFacts} PublishFacts */
/** @typedef {import("../../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */

/** @type {Record<"main" | "dev" | "push", WaysOfWorking>} */
const WAYS = {
  main: { way: "pr-into-main", main: "main", goLive: "ci" },
  dev: { way: "pr-into-develop", main: "main", develop: "develop", goLive: "ci" },
  push: { way: "push-to-main", main: "main", goLive: "ci" },
};

/** @param {Partial<PublishFacts>} over @returns {PublishFacts} */
const facts = (over) => ({
  issue: "131",
  errors: [],
  howFar: "merged",
  ways: WAYS.main,
  pr: null,
  promotion: null,
  mainCommit: null,
  deployWorkflow: "deploy.yml",
  run: null,
  branchLeft: false,
  worktrees: [],
  ...over,
});

/** @param {Partial<PublishFacts>} over */
const missing = (over) => {
  const r = publishReady(facts(over));
  return r.ready ? "" : r.missing;
};

const OPEN = { number: 7, merged: false, mergeCommit: "", headRefName: "fix/131", headRefOid: "" };
const MERGED = { ...OPEN, merged: true, mergeCommit: DEV_MERGE };

test("publishStop: stop ids on the route, legacy values read as the route's matching point", () => {
  // #201: goLive ci routes end on live; legacy "live" elsewhere reads as the route's last point.
  assert.equal(publishStop("live", WAYS.main), "live");
  assert.equal(publishStop("live", WAYS.dev), "live");
  assert.equal(publishStop("live", WAYS.push), "live");
  assert.equal(publishStop("live", { ...WAYS.main, goLive: "none" }), "merged");
  assert.equal(publishStop("live", { ...WAYS.dev, goLive: "none" }), "merged-main");
  assert.equal(publishStop("live", { ...WAYS.push, goLive: "none" }), "push");
  assert.equal(publishStop("pr", WAYS.push), "push");
  assert.equal(publishStop("merged", WAYS.push), "push");
  assert.equal(publishStop("merged-main", WAYS.main), "merged");
  assert.equal(publishStop("commit", WAYS.push), "commit");
  assert.equal(publishStop("none", WAYS.main), null);
  assert.equal(publishStop("unclear", WAYS.dev), null);
});

test("publishReady: no commit and commit expect nothing pushed on every route; none refuses there", () => {
  for (const ways of [WAYS.main, WAYS.dev, WAYS.push]) {
    for (const howFar of /** @type {const} */ (["no-commit", "commit"]))
      assert.deepEqual(publishReady(facts({ ways, howFar })), { ready: true }, ways.way);
    assert.equal(missing({ ways, howFar: "none" }), "How far is missing or unreadable");
  }
});

test("publishReady: push on a PR way expects no pull request; pr on the same way needs one", () => {
  for (const ways of [WAYS.main, WAYS.dev]) {
    assert.deepEqual(publishReady(facts({ ways, howFar: "push" })), { ready: true });
    assert.equal(missing({ ways, howFar: "pr" }), "no pull request cites #131");
    assert.deepEqual(publishReady(facts({ ways, howFar: "pr", pr: OPEN })), { ready: true });
  }
});

test("publishReady: push-to-main push needs a commit on main citing (#N), no deploy run; legacy pr reads the same", () => {
  for (const howFar of /** @type {const} */ (["push", "pr"])) {
    const ways = WAYS.push;
    assert.equal(missing({ ways, howFar }), "no commit on main cites (#131)");
    const landed = facts({ ways, howFar, mainCommit: MAIN_MERGE });
    assert.deepEqual(publishReady(landed), { ready: true });
  }
});

test("publishReady: develop pr-main keeps the branch once merged into develop; merged-main needs the promotion", () => {
  const ways = WAYS.dev;
  const left = { branchLeft: true, worktrees: ["/w/xm-131"] };
  assert.equal(missing({ ways, howFar: "pr-main", pr: OPEN }), "the pull request #7 is not merged");
  const open = { number: 9, mergeCommit: "" };
  assert.deepEqual(
    publishReady(facts({ ways, howFar: "pr-main", pr: MERGED, promotion: open, ...left })),
    { ready: true },
  );
  const atMain = { ways, howFar: /** @type {const} */ ("merged-main"), pr: MERGED };
  assert.equal(missing(atMain), "no develop → main pull request containing ddddddd is merged");
  const promotion = { number: 9, mergeCommit: MAIN_MERGE };
  assert.match(missing({ ...atMain, promotion, ...left }), /^branch fix\/131 is still there/);
  assert.deepEqual(publishReady(facts({ ...atMain, promotion })), { ready: true });
});

/** A gh that answers the issue body and logs every other call; `rows` answers any list.
 * @param {string} body @param {string[]} calls @param {unknown[]} [rows] */
const ghOf =
  (body, calls, rows = []) =>
  (/** @type {string[]} */ args) => {
    if (args[0] === "issue") return JSON.stringify({ body });
    calls.push(args.slice(0, 2).join(" "));
    return JSON.stringify(rows);
  };

/** @param {WaysOfWorking} ways @param {(a: string[]) => string} gh */
const depsOf = (ways, gh) => ({
  gh,
  git: () => "",
  ways: () => ways,
  repo: () => "o/r",
  config: () => {
    throw new Error("config read");
  },
});

test("publishReady: develop pr-main without an open develop → main pull request refuses; with one it is ready", () => {
  const atPrMain = { ways: WAYS.dev, howFar: /** @type {const} */ ("pr-main"), pr: MERGED };
  assert.equal(missing(atPrMain), "no open develop → main pull request contains ddddddd");
  const promotion = { number: 9, mergeCommit: "" };
  assert.deepEqual(publishReady(facts({ ...atPrMain, promotion })), { ready: true });
});

/** A gh for the develop way: the citing PR (merged into develop), the promotion list (the rows
 * for `--head develop`), and the compare status; logs `pr list --state <s>` and `api`.
 * @param {string} howFar @param {string[]} calls @param {unknown[]} promos */
const devGh = (howFar, calls, promos) => (/** @type {string[]} */ args) => {
  if (args[0] === "issue") return JSON.stringify({ body: `How far: ${howFar}` });
  if (args[0] === "api") {
    calls.push("api");
    return "ahead";
  }
  if (!args.includes("--head")) {
    const pr = { number: 7, title: "fix (#131)", state: "MERGED", baseRefName: "develop" };
    return JSON.stringify([{ ...pr, headRefName: "fix/131", mergeCommit: { oid: DEV_MERGE } }]);
  }
  calls.push(`pr list --state ${args[args.indexOf("--state") + 1]}`);
  return JSON.stringify(promos);
};

test("gather: develop pr-main reads the open promotion PR; merged reads none; merged-main reads the merged one", () => {
  const promo = [{ number: 9, headRefOid: "h", mergeCommit: null }];
  /** @type {string[]} */ const calls = [];
  const none = gatherPublishFacts(
    131,
    "/p",
    depsOf(WAYS.dev, devGh("pull request to main opened", calls, [])),
  );
  assert.deepEqual(calls, ["pr list --state open"]);
  assert.equal(missing(none), "no open develop → main pull request contains ddddddd");
  calls.length = 0;
  const open = gatherPublishFacts(
    131,
    "/p",
    depsOf(WAYS.dev, devGh("pull request to main opened", calls, promo)),
  );
  assert.deepEqual(calls, ["pr list --state open", "api"]);
  assert.deepEqual(open.promotion, { number: 9, mergeCommit: "" });
  assert.deepEqual(publishReady(open), { ready: true });
  calls.length = 0;
  gatherPublishFacts(131, "/p", depsOf(WAYS.dev, devGh("merged", calls, promo)));
  assert.deepEqual(calls, []);
  const landed = [{ ...promo[0], mergeCommit: { oid: MAIN_MERGE } }];
  const atMain = gatherPublishFacts(131, "/p", depsOf(WAYS.dev, devGh("merged to main", calls, landed))); // prettier-ignore
  assert.deepEqual(calls, ["pr list --state merged", "api"]);
  assert.deepEqual(publishReady(atMain), { ready: true });
});

test("gather: a stop before the push reads nothing past the issue; pr on the same way reads the PRs", () => {
  /** @type {string[]} */ const calls = [];
  const f = gatherPublishFacts(131, "/p", depsOf(WAYS.main, ghOf("How far: commit", calls)));
  assert.equal(f.howFar, "commit");
  gatherPublishFacts(131, "/p", depsOf(WAYS.push, ghOf("How far: no commit", calls)));
  assert.deepEqual(calls, []);
  assert.deepEqual(publishReady(f), { ready: true });
  const g = gatherPublishFacts(131, "/p", depsOf(WAYS.main, ghOf("How far: pr", calls)));
  assert.deepEqual(calls, ["pr list"]);
  assert.equal(missing(g), "no pull request cites #131");
});

test("gather: push-to-main push reads main's commits and no deploy config; go live reads the config", () => {
  /** @type {string[]} */ const calls = [];
  const cites = [{ sha: MAIN_MERGE, commit: { message: "flow: y (#131)" } }];
  const f = gatherPublishFacts(131, "/p", depsOf(WAYS.push, ghOf("How far: push", calls, cites)));
  assert.equal(f.mainCommit, MAIN_MERGE);
  assert.deepEqual(f.errors, []);
  assert.deepEqual(publishReady(f), { ready: true });
  const live = gatherPublishFacts(
    131,
    "/p",
    depsOf(WAYS.push, ghOf("How far: go live", [], cites)),
  );
  assert.match(missing(live), /^cannot read the deploy workflow: config read/);
});

test("publishReady: develop merged ignores the leftover branch; merged-main on the same facts refuses it", () => {
  const ways = WAYS.dev;
  const left = { branchLeft: true, worktrees: ["/w/xm-131"], pr: MERGED };
  const promotion = { number: 9, mergeCommit: MAIN_MERGE };
  assert.equal(missing({ ways, howFar: "merged", pr: OPEN }), "the pull request #7 is not merged");
  assert.deepEqual(publishReady(facts({ ways, howFar: "merged", ...left })), { ready: true });
  assert.equal(
    missing({ ways, howFar: "merged-main", promotion, ...left }),
    "branch fix/131 is still there — run issuekit cleanup --apply; worktree /w/xm-131 is still there",
  );
  const gone = { ways, howFar: /** @type {const} */ ("merged-main"), pr: MERGED, promotion };
  assert.deepEqual(publishReady(facts(gone)), { ready: true }); // a stop id asks for no deploy run
});

test("publishReady: a stop id off the route (pr-main on pr-into-main) reads as the route's last point", () => {
  const ways = WAYS.main;
  assert.equal(publishStop("pr-main", ways), "merged");
  assert.equal(missing({ ways, howFar: "pr-main" }), "no pull request cites #131");
  assert.equal(missing({ ways, howFar: "pr-main", pr: OPEN }), "the pull request #7 is not merged");
  const merged = {
    ways,
    howFar: /** @type {const} */ ("pr-main"),
    pr: { ...MERGED, mergeCommit: MAIN_MERGE },
  };
  assert.match(missing({ ...merged, branchLeft: true }), /^branch fix\/131 is still there/);
  assert.deepEqual(publishReady(facts(merged)), { ready: true });
});

test("publishReady: legacy go live asks for the deploy run only with goLive ci", () => {
  const pr = { ...MERGED, mergeCommit: MAIN_MERGE };
  const base = { howFar: /** @type {const} */ ("live"), pr, deployWorkflow: "" };
  const none = { ...WAYS.main, goLive: /** @type {const} */ ("none") };
  assert.deepEqual(publishReady(facts({ ...base, ways: none })), { ready: true });
  assert.equal(
    missing({ ...base, ways: WAYS.main }),
    "no workflow deploys on push to main — set deployWorkflow in .issuekit.json",
  );
  assert.equal(
    missing({ ...base, ways: WAYS.main, deployWorkflow: "deploy.yml" }),
    "no deploy run for mmmmmmm yet",
  );
});

test("gather: legacy go live reads no deploy config with goLive none; with goLive ci it does", () => {
  const body = "How far: go live";
  const none = { ...WAYS.main, goLive: /** @type {const} */ ("none") };
  const rows = [{ number: 7, merged_at: "x" }];
  const f = gatherPublishFacts(131, "/p", depsOf(none, ghOf(body, [], rows)));
  assert.deepEqual(f.errors, []);
  assert.equal(f.deployWorkflow, "");
  assert.equal(f.run, null);
  const ci = gatherPublishFacts(131, "/p", depsOf(WAYS.main, ghOf(body, [], rows)));
  assert.match(ci.errors.join(";"), /cannot read the deploy workflow: config read/);
});
