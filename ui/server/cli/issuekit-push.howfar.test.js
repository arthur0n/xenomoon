// push-check against the "How far" stop points (#151), facts in, STOPs out: each refusal is paired
// with an allowed case on the same route. The older how-far cases live in issuekit-push.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pushGateVerdict, stopWays, pushContractStops } from "./issuekit-push.js";
import {
  pushDecision,
  PUSH_AGENT,
  HOW_FAR_PUSH_DENY,
  HOW_FAR_UNREADABLE_ASK,
} from "../../lib/consequential.js";

/** @typedef {import("./issuekit-push.js").PushFacts} PushFacts */
/** @typedef {import("./how-far.js").HowFar} HowFar */
/** @typedef {NonNullable<PushFacts["doctrine"]>} Doctrine */

/** @type {Record<"push" | "prMain" | "prDevelop", Doctrine>} */
const WAYS = {
  push: { model: "push-to-main", prod: "main", dev: "main", worktrees: false },
  prMain: { model: "pr-into-main", prod: "main", dev: "main", worktrees: true },
  prDevelop: { model: "pr-into-develop", prod: "main", dev: "develop", worktrees: true },
};

/** Facts of a clean push of #42 that differ only in the route, the target and the line.
 * @param {Doctrine} doctrine @param {boolean} reaches @param {HowFar} howFar @returns {PushFacts} */
const facts = (doctrine, reaches, howFar) => ({
  branch: reaches ? "main" : "fix/42-x",
  current: reaches ? "main" : "fix/42-x",
  remote: "origin",
  upstream: reaches ? "origin/main" : "origin/fix/42-x",
  setUpstream: false,
  dirty: [],
  ahead: 1,
  behind: 0,
  tip: "c86e464875ff1954ab987c0a60c7b45455c9f471",
  commits: [{ sha: "abc1234", subject: "fix: thing (#42)" }],
  rangeError: null,
  issues: [
    {
      num: "42",
      readable: true,
      labels: ["qa:pass", "review:pass"],
      qa: { state: "pass", sha: "abc1234", heading: "## 🧪 QA — PASS" },
      review: { state: "pass", sha: "abc1234", heading: "## 🔎 REVIEW — pass" },
      howFar,
      pipeline: true,
    },
  ],
  checks: { kind: "pr", pr: 7, failed: [], pending: [], hard: [], headSha: "", headRel: "unknown", detail: "PR #7" }, // prettier-ignore
  doctrine,
  reaches,
});

/** @param {PushFacts} f */
const stopsOf = (f) => pushGateVerdict(f).stops;

test("work-branch push: no commit and commit STOP with the push sentence; push and later pass", () => {
  for (const howFar of /** @type {const} */ (["no-commit", "commit"])) {
    const stops = stopsOf(facts(WAYS.prMain, false, howFar));
    assert.equal(stops.length, 1, howFar);
    assert.match(stops[0] ?? "", /^Issue #42 has "How far: [a-z ]+", so a push is past what the owner allowed: the issue stays at state Ready/, howFar); // prettier-ignore
  }
  for (const howFar of /** @type {const} */ (["push", "pr", "merged", "live"]))
    assert.deepEqual(stopsOf(facts(WAYS.prMain, false, howFar)), [], howFar);
});

test("work-branch push: no line and an unreadable line keep today's pass", () => {
  for (const howFar of /** @type {const} */ (["none", "unclear"]))
    assert.deepEqual(stopsOf(facts(WAYS.prDevelop, false, howFar)), [], howFar);
});

test("push-to-main: the push lands on main, so commit STOPs it and push allows it", () => {
  const refused = stopsOf(facts(WAYS.push, true, "commit"));
  assert.equal(refused.length, 1);
  assert.match(refused[0] ?? "", /^Issue #42 has "How far: commit", so landing on `main` \(go live\) is past/); // prettier-ignore
  assert.deepEqual(stopsOf(facts(WAYS.push, true, "push")), []);
  assert.deepEqual(stopsOf(facts(WAYS.push, true, "live")), [], "legacy go live keeps its pass");
});

test("a push reaching main: merged allows it under pr-into-main, needs merged to main under pr-into-develop", () => {
  assert.deepEqual(stopsOf(facts(WAYS.prMain, true, "merged")), []);
  assert.equal(stopsOf(facts(WAYS.prMain, true, "pr")).length, 1);
  assert.match(stopsOf(facts(WAYS.prDevelop, true, "merged"))[0] ?? "", /^Issue #42 has "How far: merged", so landing on `main`/); // prettier-ignore
  assert.deepEqual(stopsOf(facts(WAYS.prDevelop, true, "merged-main")), []);
  assert.deepEqual(
    stopsOf(facts(WAYS.prDevelop, true, "live")),
    [],
    "legacy go live keeps its pass",
  );
});

test("stopWays: no recorded doctrine gives null; a recorded one gives the project's ways, develop only under pr-into-develop", () => {
  assert.equal(stopWays(null), null);
  assert.deepEqual(stopWays(WAYS.push), { way: "push-to-main", main: "main", goLive: "none" });
  assert.deepEqual(stopWays(WAYS.prMain), { way: "pr-into-main", main: "main", goLive: "none" });
  assert.deepEqual(stopWays(WAYS.prDevelop), { way: "pr-into-develop", main: "main", goLive: "none", develop: "develop" }); // prettier-ignore
});

test("a push reaching main with no recorded doctrine reads the full stop list, so merged is refused and merged to main allowed", () => {
  const noWay = (/** @type {HowFar} */ howFar) => ({ ...facts(WAYS.prMain, true, howFar), doctrine: null }); // prettier-ignore
  assert.equal(stopsOf(noWay("merged")).filter((s) => s.startsWith("Issue #42")).length, 1);
  assert.deepEqual(stopsOf(noWay("merged-main")), []);
});

// #151 C1: the ACTUAL push boundary. `pushContractStops` feeds the same check into pushDecision.
/** @typedef {{ readable?: boolean, throws?: boolean, noRepo?: boolean, subject?: string }} IoOpts */
/** Reads of a push of fix/42 whose one commit cites #42, the issue's line `howFar`, injected.
 * @param {HowFar} howFar @param {IoOpts} [o]
 * @returns {typeof import("./issuekit-push.js").PUSH_CONTRACT_IO} */
const io = (howFar, o = {}) => ({
  remoteOf: () => null,
  commits: () => {
    if (o.throws) throw new Error("no repo");
    return [{ sha: "abc1234", subject: o.subject ?? "fix: thing (#42)" }];
  },
  repos: () => {
    if (o.noRepo) throw new Error("No repo");
    return { code: "o/r", issues: "o/r", form: "hash" };
  },
  issue: (_repo, num) => {
    const i = facts(WAYS.prMain, false, howFar).issues[0];
    assert.ok(i);
    return { ...i, num, readable: o.readable ?? true };
  },
});
/** The verdict the push lane and the hook surface get on `cmd` (default the routine push).
 * @param {HowFar} howFar @param {IoOpts} [o] */
const actual = (howFar, o, cmd = "git push origin fix/42-x") => {
  const c = pushContractStops(cmd, "/x", WAYS.prMain, false, io(howFar, o));
  return [pushDecision(PUSH_AGENT, true, "ask", false, c.stops, c.unreadable), pushDecision(null, true, "allow", false, c.stops, c.unreadable)]; // prettier-ignore
};

test("actual push of a work branch: no commit and commit are DENIED on both surfaces; push, the same fixture, is allowed", () => {
  for (const howFar of /** @type {const} */ (["no-commit", "commit"]))
    for (const d of actual(howFar)) {
      assert.equal(d.verdict, "deny", howFar);
      assert.ok(d.message.startsWith(HOW_FAR_PUSH_DENY), howFar);
      assert.match(d.message, /Issue #42 has "How far: [a-z ]+", so a push is past/, howFar);
    }
  for (const howFar of /** @type {const} */ (["push", "pr", "merged", "live"]))
    for (const d of actual(howFar)) assert.equal(d.verdict, "allow", howFar);
});

test("actual push: no How far line, or no cited issue (even with no issues repo), keeps today's allow", () => {
  for (const d of [...actual("none"), ...actual("commit", { subject: "fix: thing", noRepo: true })])
    assert.deepEqual(d, { verdict: "allow", message: "" });
});

test("actual push: an unreadable line, an unreadable issue or a failed read ASKS, naming what was not read; readable at push allows", () => {
  /** @type {[HowFar, IoOpts, RegExp][]} */
  const cases = [
    ["unclear", {}, /issue #42 has a "How far" line that cannot be read/],
    ["push", { readable: false }, /issue #42 could not be read/],
    ["push", { throws: true }, /a git or gh read failed: no repo/],
    ["push", { noRepo: true }, /a git or gh read failed: No repo/],
  ];
  for (const [howFar, o, why] of cases)
    for (const d of actual(howFar, o)) {
      assert.equal(d.verdict, "ask", String(why));
      assert.ok(d.message.startsWith(HOW_FAR_UNREADABLE_ASK), String(why));
      assert.match(d.message, why);
    }
  for (const d of actual("push")) assert.deepEqual(d, { verdict: "allow", message: "" });
});

test("actual push of another shape (refspec, --all, --mirror, tags, bare) ASKS where today allows; the routine shape allows", () => {
  for (const cmd of [
    "git push origin HEAD:fix/x",
    "git push --all origin",
    "git push --mirror origin",
    "git push origin --tags",
    "git push",
  ])
    // prettier-ignore
    for (const d of actual("push", {}, cmd)) {
      assert.equal(d.verdict, "ask", cmd);
      assert.match(d.message, /not the routine `git push <remote> <branch>` shape/, cmd);
    }
  for (const d of actual("push")) assert.equal(d.verdict, "allow");
});

test("actual push reaching main under push-to-main: commit is DENIED even under policy allow; push is allowed; no line still asks", () => {
  const at = (/** @type {HowFar} */ h) =>
    pushContractStops("git push origin main", "/x", WAYS.push, true, io(h));
  const dec = (/** @type {"ask" | "allow"} */ p, /** @type {HowFar} */ h) =>
    pushDecision(null, false, p, true, at(h).stops, at(h).unreadable);
  assert.equal(dec("allow", "commit").verdict, "deny");
  assert.equal(dec("allow", "push").verdict, "allow");
  assert.deepEqual(dec("ask", "none"), pushDecision(null, false, "ask", true), "today's ask");
});
