// The merge/promote contract decision and the PR's cited issues, tested without gh or git:
// facts in, STOPs/FLAGs out. A refusal is asserted by its sentence, not by a count alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  boardMoveLines,
  contractStops,
  prCitedIssues,
  prMove,
  prTarget,
  promoteLane,
  noWay,
  branchIsForIssue,
  mayLinkUpstream,
} from "./issuekit-plumb.js";
import { deployBranch, deployVerdict } from "./issuekit-plumb.deploy.js";
import { stopWays } from "./issuekit-push.js";

/** @typedef {import("./issuekit-push.js").Doctrine} Ways */
/** @type {{ push: NonNullable<Ways>, prMain: NonNullable<Ways>, prDevelop: NonNullable<Ways> }} */
const WAYS = {
  push: { model: "push-to-main", prod: "main", dev: "main", worktrees: false },
  prMain: { model: "pr-into-main", prod: "main", dev: "main", worktrees: true },
  prDevelop: { model: "pr-into-develop", prod: "main", dev: "develop", worktrees: true },
};
const NO_FALLBACK = () => {
  throw new Error("fallback must not be called");
};

/** @param {string} num @param {import("./how-far.js").HowFar} howFar @param {boolean} [readable] */
const issue = (num, howFar, readable = true) => ({ num, readable, howFar });

test("branchIsForIssue: a prefix, then a last segment starting <N>-", () => {
  assert.equal(branchIsForIssue("fix/12-x", "12"), true);
  assert.equal(branchIsForIssue("feat/12-x", 12), true);
  assert.equal(branchIsForIssue("team/fix/12-x", "12"), true);
});

test("branchIsForIssue: another number, no prefix, no number, or no issue is not", () => {
  assert.equal(branchIsForIssue("fix/123-x", "12"), false);
  assert.equal(branchIsForIssue("fix/1-x", "12"), false);
  assert.equal(branchIsForIssue("12-x", "12"), false);
  assert.equal(branchIsForIssue("fix/12-x/other", "12"), false);
  assert.equal(branchIsForIssue("main", "12"), false);
  assert.equal(branchIsForIssue("fix/12-x", undefined), false);
  assert.equal(branchIsForIssue("fix/12-x", true), false);
});

test("mayLinkUpstream: --issue only for its own branch; --set-upstream as before; no flag never", () => {
  assert.equal(mayLinkUpstream("fix/12-x", { issue: "12" }), true);
  assert.equal(mayLinkUpstream("fix/13-x", { issue: "12" }), false);
  assert.equal(mayLinkUpstream("fix/12-x", {}), false);
  assert.equal(mayLinkUpstream("main", { "set-upstream": true }), true);
});

test("contractStops: every How far value against both moves", () => {
  /** @type {[import("./how-far.js").HowFar, "merge" | "deploy", boolean][]} */
  const table = [
    ["live", "merge", false],
    ["live", "deploy", false],
    ["merged", "merge", false],
    ["merged", "deploy", true],
    ["pr", "merge", true],
    ["pr", "deploy", true],
    ["unclear", "merge", true],
    ["unclear", "deploy", true],
  ];
  const says = { merge: "a merge", deploy: "landing on `main` \\(go live\\)" };
  for (const [howFar, move, stops] of table) {
    const v = contractStops({ move, issues: [issue("5", howFar)], main: "main" });
    assert.equal(v.stops.length, stops ? 1 : 0, `${howFar} x ${move}`);
    if (stops)
      assert.match(
        v.stops[0] ?? "",
        new RegExp(`^Issue #5 .*so ${says[move]} is past what the owner allowed`),
        `${howFar} x ${move}`,
      );
    assert.deepEqual(v.flags, [], `${howFar} x ${move}: no flag`);
  }
});

test("contractStops: no line is a FLAG, never a STOP, for either move", () => {
  for (const move of /** @type {const} */ (["merge", "deploy"])) {
    const v = contractStops({ move, issues: [issue("8", "none")] });
    assert.deepEqual(v.stops, [], move);
    assert.equal(v.flags.length, 1, move);
    assert.match(v.flags[0] ?? "", /^#8 has no "How far" line — not checked against a contract/);
  }
});

test("contractStops: an unreadable issue STOPs, saying the contract cannot be checked", () => {
  const v = contractStops({ move: "merge", issues: [issue("9", "none", false)] });
  assert.deepEqual(v.stops, ["could not read #9, so the contract cannot be checked"]);
  assert.deepEqual(v.flags, []);
});

test("contractStops: no issue gives one FLAG that carries `what`", () => {
  const named = contractStops({ move: "merge", issues: [], what: "PR #12" });
  assert.deepEqual(named.stops, []);
  assert.deepEqual(named.flags, ["PR #12 cites no issue — nothing to check against a contract"]);
  const plain = contractStops({ move: "deploy", issues: [] });
  assert.match(plain.flags[0] ?? "", /^the change cites no issue/);
});

test("contractStops: two issues with different lines under deploy give one STOP, for the short one", () => {
  const v = contractStops({
    move: "deploy",
    issues: [issue("1", "live"), issue("2", "merged")],
    main: "main",
  });
  assert.equal(v.stops.length, 1);
  assert.match(
    v.stops[0] ?? "",
    /^Issue #2 has "How far: merged", so landing on `main` \(go live\) is past/,
  );
});

test("contractStops: a deploy stop names the main branch it is given", () => {
  const v = contractStops({ move: "deploy", issues: [issue("3", "merged")], main: "production" });
  assert.match(v.stops[0] ?? "", /^Issue #3 has "How far: merged", so landing on `production` \(go live\) is past/); // prettier-ignore
  const unnamed = contractStops({ move: "deploy", issues: [issue("3", "merged")] });
  assert.match(unnamed.stops[0] ?? "", /so landing on the main branch \(go live\) is past/);
});

// #151: with the project's way, each move is judged on its route (stopWays draws it).
/** @param {NonNullable<Ways>} w */
const routeOf = (w) => stopWays(w);

test("contractStops (#151): a merge into develop needs merged; a pull request needs pull request opened", () => {
  const into = (
    /** @type {import("./how-far.js").HowFar} */ howFar,
    /** @type {"merge" | "pr"} */ move,
  ) => contractStops({ move, issues: [issue("6", howFar)], ways: routeOf(WAYS.prDevelop) }).stops;
  assert.match(
    into("pr", "merge")[0] ?? "",
    /^Issue #6 has "How far: pull request opened", so a merge is past/,
  );
  assert.deepEqual(into("merged", "merge"), []);
  assert.match(
    into("push", "pr")[0] ?? "",
    /^Issue #6 has "How far: push", so opening a pull request is past/,
  );
  assert.deepEqual(into("pr", "pr"), []);
});

test("contractStops (#151): a merge into main needs merged on pr-into-main, merged to main on pr-into-develop", () => {
  const intoMain = (
    /** @type {NonNullable<Ways>} */ w,
    /** @type {import("./how-far.js").HowFar} */ howFar,
  ) =>
    contractStops({ move: "deploy", issues: [issue("7", howFar)], main: "main", ways: routeOf(w) })
      .stops;
  assert.deepEqual(intoMain(WAYS.prMain, "merged"), []);
  assert.match(
    intoMain(WAYS.prMain, "pr")[0] ?? "",
    /^Issue #7 has "How far: pull request opened", so landing on `main`/,
  );
  assert.match(
    intoMain(WAYS.prDevelop, "merged")[0] ?? "",
    /^Issue #7 has "How far: merged", so landing on `main`/,
  );
  assert.deepEqual(intoMain(WAYS.prDevelop, "merged-main"), []);
  assert.deepEqual(intoMain(WAYS.prDevelop, "live"), [], "legacy go live keeps its pass");
  assert.deepEqual(intoMain(WAYS.prMain, "live"), [], "legacy go live keeps its pass");
});

test("contractStops (#151): opening a pull request is refused under push-to-main at every line, allowed at pull request opened under pr-into-main", () => {
  const open = (
    /** @type {NonNullable<Ways>} */ w,
    /** @type {import("./how-far.js").HowFar} */ howFar,
  ) => contractStops({ move: "pr", issues: [issue("6", howFar)], ways: routeOf(w) }).stops;
  /** @type {import("./how-far.js").HowFar[]} */
  const every = ["no-commit", "commit", "push", "pr", "merged", "pr-main", "merged-main", "live", "unclear"]; // prettier-ignore
  for (const howFar of every) {
    const stops = open(WAYS.push, howFar);
    assert.equal(stops.length, 1, howFar);
    assert.match(stops[0] ?? "", /^Issue #6 .*so opening a pull request is past what the owner allowed/, howFar); // prettier-ignore
  }
  assert.deepEqual(open(WAYS.prMain, "pr"), []);
  assert.equal(open(WAYS.prMain, "push").length, 1);
});

test("prMove (#151): a pull request into main under pr-into-develop is pr-main; into develop, and on the other ways, pr", () => {
  assert.equal(prMove("main", WAYS.prDevelop), "pr-main");
  assert.equal(prMove("develop", WAYS.prDevelop), "pr");
  assert.equal(prMove("main", WAYS.prMain), "pr");
  assert.equal(prMove("main", WAYS.push), "pr");
  assert.equal(prMove("main", null), "pr");
});

test("contractStops (#151): the develop → main pull request is refused at merged, allowed at pull request to main opened; a feature pull request into develop at pull request opened", () => {
  const open = (
    /** @type {"pr" | "pr-main"} */ move,
    /** @type {import("./how-far.js").HowFar} */ howFar,
  ) => contractStops({ move, issues: [issue("6", howFar)], main: "main", ways: routeOf(WAYS.prDevelop) }).stops; // prettier-ignore
  assert.match(open("pr-main", "merged")[0] ?? "", /^Issue #6 has "How far: merged", so opening a pull request into `main` is past/); // prettier-ignore
  assert.deepEqual(open("pr-main", "pr-main"), []);
  assert.deepEqual(open("pr", "pr"), []);
  assert.equal(open("pr", "push").length, 1);
});

test("prCitedIssues: (#N) in the title", () => {
  assert.deepEqual(prCitedIssues("fix: thing (#12)", ""), ["12"]);
});

test("prCitedIssues, the pull request title (#234): (#N, slice K) and (#A, #B) in both forms; PR #9 is not", () => {
  assert.deepEqual(prCitedIssues("fix: x (#234, slice 1)", ""), ["234"]);
  assert.deepEqual(prCitedIssues("fix: x (#147, #76) (PR #9)", ""), ["147", "76"]);
  assert.deepEqual(prCitedIssues("fix: x (issue 234, slice 1)", "", "words"), ["234"]);
  assert.deepEqual(prCitedIssues("fix: x (issue 147, issue 76)", "Refs (issue 5, slice 2)", "words"), ["147", "76", "5"]); // prettier-ignore
});

test("prCitedIssues: a Refs list reads every number, in any case, each issue once", () => {
  assert.deepEqual(prCitedIssues("", "Refs #3, #4 and #9"), ["3", "4", "9"]);
  assert.deepEqual(prCitedIssues("", "REFS #5\n\nrefs #6"), ["5", "6"]);
  assert.deepEqual(prCitedIssues("x (#3)", "Refs #3, #4\nRefs #4"), ["3", "4"]);
});

test("prCitedIssues: only Refs and the title cite — `see #99` is not read, and neither is `Closes #7`", () => {
  assert.deepEqual(prCitedIssues("", "see #99 for context"), []);
  // Real behaviour: the pattern is `refs` only, so `Closes #7` cites nothing.
  assert.deepEqual(prCitedIssues("", "Closes #7"), []);
  assert.deepEqual(prCitedIssues("", "see #99\nCloses #7\nRefs #1"), ["1"]);
});

test("prTarget: --base wins; else develop under pr-into-develop, main under the other two ways", () => {
  assert.equal(prTarget({ base: "hotfix" }, WAYS.prDevelop), "hotfix");
  assert.equal(prTarget({ base: "hotfix" }, null), "hotfix");
  assert.equal(prTarget({}, WAYS.prDevelop), "develop");
  assert.equal(prTarget({}, WAYS.prMain), "main");
  assert.equal(prTarget({}, WAYS.push), "main");
});

test("prTarget: no block and no --base refuses, naming the settings block and the setup questions", () => {
  assert.throws(
    () => prTarget({}, null),
    (e) =>
      e instanceof Error &&
      /`\.xenomoon\/settings\.json` has no valid `waysOfWorking` block/.test(e.message) &&
      /setup questions/.test(e.message) &&
      /pass --base <branch>/.test(e.message) &&
      !/trunk|pr-main|staged|prodBranch/.test(e.message),
  );
});

test("promoteLane: under pr-into-develop merges develop into main; --from/--to still override", () => {
  assert.deepEqual(promoteLane({}, WAYS.prDevelop), { from: "develop", to: "main" });
  assert.deepEqual(promoteLane({ from: "rc", to: "prod" }, WAYS.prDevelop), {
    from: "rc",
    to: "prod",
  });
  assert.throws(() => promoteLane({ from: "main" }, WAYS.prDevelop), /both `main`/);
});

test("promoteLane: any other way, or no block, refuses in Git terms", () => {
  for (const w of [WAYS.push, WAYS.prMain])
    assert.throws(
      () => promoteLane({ from: "develop", to: "main" }, w),
      (e) =>
        e instanceof Error &&
        /pull request into `develop`/.test(e.message) &&
        e.message.includes(`\`${w.model}\``) &&
        !/trunk|pr-main|staged|promotion model/.test(e.message),
    );
  assert.throws(() => promoteLane({}, null), /no valid `waysOfWorking` block/);
});

test("deployBranch: --branch wins, else main from the block, else the repo's default branch", () => {
  assert.equal(deployBranch({ branch: "rel" }, WAYS.prDevelop, NO_FALLBACK), "rel");
  assert.equal(deployBranch({}, { model: "pr-into-main", prod: "live", dev: "live", worktrees: true }, NO_FALLBACK), "live"); // prettier-ignore
  assert.equal(
    deployBranch({}, null, () => "default-br"),
    "default-br",
  );
});

test("the no-way refusal names the folder looked in", () => {
  assert.match(noWay("/some/where"), /^no way of working recorded for \/some\/where: /);
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ik-noway-")));
  const was = process.cwd();
  try {
    process.chdir(dir); // the default folder is the cwd's way-of-working folder
    assert.throws(
      () => prTarget({}, null),
      (/** @type {Error} */ e) => e.message.includes(dir),
    );
    assert.throws(
      () => promoteLane({}, null),
      (/** @type {Error} */ e) => e.message.includes(dir),
    );
  } finally {
    process.chdir(was);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("boardMoveLines: after a merge, one next line per cited issue asks the flow with op next, then op flow", () => {
  assert.deepEqual(boardMoveLines(12, ["84"]), [
    'next: move issue #84 on the board now, in this same turn: ask the flow with op next for the move ({op:"next", issue:84}), then make it with op "flow" ({op:"flow", issue:84, to:<the move it names>}).',
  ]);
  assert.deepEqual(
    boardMoveLines(12, ["1", "2"]).map((l) => l.slice(0, 22)),
    ["next: move issue #1 on", "next: move issue #2 on"],
  );
});

test("boardMoveLines: a PR that cites no issue is named, with the order to find its issue", () => {
  const [line, ...rest] = boardMoveLines(12, []);
  assert.equal(rest.length, 0);
  assert.match(
    line ?? "",
    /^next: PR #12 cites no issue — find its issue, then move it on the board now/,
  );
  assert.match(line ?? "", /ask the flow with op next for the move/);
});

const TIP = "c0ffee1234567890c0ffee1234567890c0ffee12";

test("deployVerdict: a green run of the tip commit passes with the ✓ line and its link", () => {
  const v = deployVerdict("deploy.yml", "main", TIP, { state: "success", url: "https://x/r/1" });
  assert.deepEqual(v, { ok: true, line: "deploy-check ✓ deploy.yml on main (c0ffee1): success — https://x/r/1" }); // prettier-ignore
});

test("deployVerdict: a red run fails naming the failed step; a running one fails saying it is still running", () => {
  const red = deployVerdict("deploy.yml", "main", TIP, { state: "failed", url: "https://x/r/2", failedStep: "deploy / Upload" }); // prettier-ignore
  assert.equal(red.ok, false);
  assert.match(red.line, /^deploy-check ✗ deploy\.yml on main \(c0ffee1\): failed at "deploy \/ Upload" — https:\/\/x\/r\/2$/); // prettier-ignore
  const running = deployVerdict("deploy.yml", "main", TIP, { state: "running", url: "https://x/r/3" }); // prettier-ignore
  assert.equal(running.ok, false);
  assert.match(running.line, /^deploy-check ✗ .*still running, not waited on — https:\/\/x\/r\/3$/);
});

test("deployVerdict: no run for the tip fails, naming the full sha", () => {
  const v = deployVerdict("deploy.yml", "main", TIP, { state: "none" });
  assert.deepEqual(v, { ok: false, line: `deploy-check ✗ deploy.yml on main: no run for the tip commit ${TIP}` }); // prettier-ignore
});
