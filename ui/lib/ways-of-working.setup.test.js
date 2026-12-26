// ways-of-working.js (#151): the project setup questions asked one at a time, the way derived
// from develop + branches, the optional defaultStop in the block.
import { test } from "node:test";
import assert from "node:assert/strict";
import { STOP_IDS, STOP_LABELS } from "./stop-points.js";
import {
  SETUP_ORDER,
  SETUP_QUESTIONS,
  nextSetupKind,
  howFarOptions,
  parseWaysOfWorking,
  proposeWays,
  setupAnswers,
  sessionText,
  setupQuestion,
  wayOf,
} from "./ways-of-working.js";
import { savedStop } from "./question-preset.howfar.js";

/** @typedef {import("./types.js").Task} Task */
/** @typedef {import("./ways-of-working.js").SetupKind} SetupKind */
/** @typedef {import("./stop-points.js").StopId} StopId */

const PTM = /** @type {const} */ ({ way: "push-to-main", main: "main", goLive: "ci" });
const PIM = /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "none" });
const PID = /** @type {const} */ ({ ...PIM, way: "pr-into-develop", develop: "dev" });
const NAMES = { main: "trunk", develop: "develop" };

/** The label of a setup option. @param {SetupKind} kind @param {string} id */
const label = (kind, id) => SETUP_QUESTIONS[kind].options.find((o) => o.id === id)?.label ?? "";

/** An answered question task. @param {SetupKind} preset @param {string} answer @param {string} [created] */
const answered = (preset, answer, created = "2026-12-09T00:00:00.000Z") =>
  /** @type {Task} */ ({ id: `${preset}-${created}`, kind: "question", preset, answer, created });

test("parse (#151): defaultStop on the route is kept; off the route, unknown or non-string is null; old blocks unchanged", () => {
  assert.deepEqual(parseWaysOfWorking({ ...PTM, defaultStop: "push" }), {
    ...PTM,
    defaultStop: "push",
  });
  assert.deepEqual(
    parseWaysOfWorking({ ...PID, defaultStop: "merged-main" })?.defaultStop,
    "merged-main",
  );
  assert.deepEqual(
    parseWaysOfWorking({ ...PIM, defaultStop: "no-commit" })?.defaultStop,
    "no-commit",
  );
  for (const bad of ["pr", "merged-main", "go live", 3, null]) {
    assert.equal(parseWaysOfWorking({ ...PTM, defaultStop: bad }), null, String(bad));
  }
  // #201: live is a legal default only on a goLive-ci route.
  assert.equal(parseWaysOfWorking({ ...PTM, defaultStop: "live" })?.defaultStop, "live");
  assert.equal(parseWaysOfWorking({ ...PTM, goLive: "none", defaultStop: "live" }), null);
  assert.equal(parseWaysOfWorking({ ...PIM, defaultStop: "live" }), null);
  assert.equal(parseWaysOfWorking({ ...PIM, defaultStop: "pr-main" }), null);
  for (const old of [PTM, PIM, PID]) {
    const p = parseWaysOfWorking(old);
    assert.deepEqual(p, old);
    assert.equal("defaultStop" in (p ?? {}), false);
  }
});

test("wayOf (#151): develop implies pull requests into it; else branches decide; unknown or incoherent is null", () => {
  assert.equal(wayOf({ develop: "staging" }), "pr-into-develop");
  assert.equal(wayOf({ develop: "staging", branches: true }), "pr-into-develop");
  assert.equal(wayOf({ develop: "staging", branches: false }), null);
  assert.equal(wayOf({ develop: null, branches: true }), "pr-into-main");
  assert.equal(wayOf({ develop: null, branches: false }), "push-to-main");
  assert.equal(wayOf({ develop: null }), null);
  assert.equal(wayOf({ branches: true }), null);
  assert.equal(wayOf({}), null);
});

test("nextSetupKind (#151): in order, go-live last; a develop branch skips branches, no branches skips worktree", () => {
  assert.deepEqual(
    [...SETUP_ORDER],
    ["develop", "branches", "worktree", "default-stop", "go-live"],
  );
  assert.equal(nextSetupKind({}), "develop");
  assert.equal(nextSetupKind({ develop: null }), "branches");
  assert.equal(nextSetupKind({ develop: "dev" }), "worktree");
  assert.equal(nextSetupKind({ develop: null, branches: true }), "worktree");
  assert.equal(nextSetupKind({ develop: null, branches: false }), "default-stop");
  const route = { develop: null, branches: true, worktree: false };
  assert.equal(nextSetupKind(route), "default-stop");
  assert.equal(nextSetupKind({ ...route, defaultStop: "pr" }), "go-live");
  assert.equal(nextSetupKind({ ...route, defaultStop: "pr", goLive: "ci" }), null);
  assert.equal(nextSetupKind({ goLive: "ci" }), "develop");
});

test("setupQuestion (#151): default-stop offers only the route's stop points; develop names the proposed branch", () => {
  const ids = (/** @type {import("./ways-of-working.js").SetupAnswers} */ a) =>
    setupQuestion("default-stop", a, NAMES).options.map((o) => o.id);
  assert.deepEqual(ids({ develop: null, branches: false }), ["no-commit", "commit", "push"]);
  assert.deepEqual(ids({ develop: null, branches: true }), [
    "no-commit",
    "commit",
    "push",
    "pr",
    "merged",
  ]);
  assert.deepEqual(ids({ develop: "staging" }), [...STOP_IDS]);
  const dev = setupQuestion("default-stop", { develop: "staging" }, NAMES).options;
  assert.equal(dev.find((o) => o.id === "merged-main")?.meaning, "`staging` merged into `trunk`.");
  for (const o of dev) assert.equal(o.label, STOP_LABELS[/** @type {StopId} */ (o.id)]);
  const develop = setupQuestion("develop", {}, { main: "main", develop: "development" });
  assert.match(develop.options[1]?.meaning ?? "", /`development` first/);
  assert.equal(setupQuestion("branches", {}, NAMES), SETUP_QUESTIONS.branches);
});

test("setupQuestion (#151 fix): kept words that are a safe branch name add the develop confirmation option", () => {
  const ids = (/** @type {string | undefined} */ w) =>
    setupQuestion("develop", {}, NAMES, w).options.map((o) => o.id);
  const q = setupQuestion("develop", {}, NAMES, " staging ");
  assert.deepEqual(q.options.at(-1), {
    id: "develop:staging",
    label: "Main plus a develop branch named `staging`",
    meaning: q.options.at(-1)?.meaning,
  });
  assert.match(q.options.at(-1)?.meaning ?? "", /`staging` first/);
  assert.deepEqual(ids(undefined), ["main-only", "develop"]);
  assert.deepEqual(ids("none, just main"), ["main-only", "develop"]);
  assert.deepEqual(ids("trunk"), ["main-only", "develop"]);
  assert.deepEqual(ids("none"), ["main-only", "develop", "develop:none"]);
});

test("SETUP_QUESTIONS (#151): the new kinds, their option ids and labels; default-stop lists every stop label", () => {
  const ids = (/** @type {SetupKind} */ k) => SETUP_QUESTIONS[k].options.map((o) => o.id);
  assert.deepEqual(ids("develop"), ["main-only", "develop"]);
  assert.deepEqual(ids("branches"), ["yes", "no"]);
  assert.deepEqual(ids("worktree"), ["yes", "no"]);
  assert.deepEqual(ids("default-stop"), [...STOP_IDS]);
  for (const k of SETUP_ORDER) {
    for (const o of SETUP_QUESTIONS[k].options) {
      assert.ok(o.label && o.meaning && !o.meaning.includes("\n"), `${k} ${o.id}`);
      assert.notEqual(o.label, "go live");
    }
  }
});

// #151 fix: a typed develop name is no answer; the confirmation option's label is.
test("setupAnswers (#151): labels become values, the develop confirmation label is the branch, the newest answer wins", () => {
  assert.deepEqual(setupAnswers([answered("develop", " staging ")], "develop"), {});
  const tasks = [
    answered("develop", label("develop", "main-only"), "2026-12-01"),
    answered("develop", "Main plus a develop branch named `staging`", "2026-12-02"),
    answered("worktree", label("worktree", "no")),
    answered("default-stop", "merged to main"),
    answered("go-live", label("go-live", "ci")),
  ];
  assert.deepEqual(setupAnswers(tasks, "develop"), {
    develop: "staging",
    worktree: false,
    defaultStop: "merged-main",
    goLive: "ci",
  });
  const only = [answered("develop", label("develop", "develop")), answered("branches", "maybe")];
  assert.deepEqual(setupAnswers(only, "development"), { develop: "development" });
  const main = [
    answered("develop", label("develop", "main-only")),
    answered("branches", label("branches", "no")),
  ];
  assert.deepEqual(setupAnswers(main, "develop"), { develop: null, branches: false });
});

test("setupAnswers (#151): a default stop off the answered route, go live, an unsafe branch or an open question is no answer", () => {
  const push = [
    answered("develop", label("develop", "main-only")),
    answered("branches", label("branches", "no")),
  ];
  assert.equal(
    setupAnswers([...push, answered("default-stop", "pull request opened")], "d").defaultStop,
    undefined,
  );
  assert.equal(
    setupAnswers([...push, answered("default-stop", "go live")], "d").defaultStop,
    undefined,
  );
  assert.equal(setupAnswers([...push, answered("default-stop", "push")], "d").defaultStop, "push");
  assert.equal(setupAnswers([answered("develop", "-x; rm")], "d").develop, undefined);
  const open = /** @type {Task} */ ({ id: "q", kind: "question", preset: "develop", created: "x" });
  assert.deepEqual(setupAnswers([open], "d"), {});
});

test("proposeWays (#151): carries the answered defaultStop and worktree false; a stop off the route records nothing", () => {
  const facts = { branch: "main", deployWorkflows: [] };
  const p = proposeWays({ ...facts, way: "pr-into-main", defaultStop: "pr", worktree: false });
  assert.deepEqual(p, {
    way: "pr-into-main",
    main: "main",
    goLive: "none",
    worktree: false,
    defaultStop: "pr",
  });
  assert.equal(
    "worktree" in (proposeWays({ ...facts, way: "pr-into-main", worktree: true }) ?? {}),
    false,
  );
  assert.equal(proposeWays({ ...facts, way: "push-to-main", defaultStop: "pr" }), null);
});

test("worktree (#151): asked only once branches is yes; default-stop is exactly 3 under push-to-main, 7 under a develop branch", () => {
  assert.equal(nextSetupKind({ develop: null }), "branches");
  assert.equal(nextSetupKind({ develop: null, branches: false }), "default-stop");
  assert.equal(nextSetupKind({ develop: null, branches: true }), "worktree");
  assert.equal(
    setupQuestion("worktree", { develop: null, branches: true }, NAMES),
    SETUP_QUESTIONS.worktree,
  );
  const ids = (/** @type {import("./ways-of-working.js").SetupAnswers} */ a) =>
    setupQuestion("default-stop", a, NAMES).options.map((o) => o.id);
  const push = ids({ develop: null, branches: false });
  const dev = ids({ develop: "staging", worktree: true });
  assert.deepEqual(push, ["no-commit", "commit", "push"]);
  assert.equal(push.length, 3);
  assert.equal(dev.length, 7);
});

test("old block (#151): no defaultStop and no worktree parses unchanged; howFarOptions marks no default", () => {
  const old = { way: "pr-into-develop", main: "main", develop: "dev", goLive: "ci" };
  const p = parseWaysOfWorking(old);
  assert.deepEqual(p, old);
  assert.equal("defaultStop" in (p ?? {}), false);
  assert.equal("worktree" in (p ?? {}), false);
  const opts = howFarOptions(p);
  assert.equal(opts.length, 8);
  assert.equal(opts.filter((o) => /default stop/.test(o.meaning)).length, 0);
  assert.deepEqual(
    opts.map((o) => o.id),
    [...STOP_IDS, "live"],
  );
});

test("parse (#201): defaultStop live is kept on every way under goLive ci and refused under none", () => {
  for (const base of [PTM, PIM, PID]) {
    const ci = { ...base, goLive: /** @type {const} */ ("ci"), defaultStop: "live" };
    assert.equal(parseWaysOfWorking(ci)?.defaultStop, "live", base.way);
    assert.equal(parseWaysOfWorking({ ...ci, goLive: "none" }), null, base.way);
  }
});

// #278: the session text says How far follows the project's default, with no card.
test("sessionText (#278): the default is followed with no card; no default: default-stop asked once", () => {
  const rule = /each issue follows the project's default stop, with no How far card; ask kind how-far for an issue only when the owner says this issue is different/; // prettier-ignore
  const withDefault = sessionText({ ...PTM, defaultStop: "live" });
  assert.match(withDefault, rule);
  assert.match(withDefault, /The default stop is "go live"\./);
  const none = sessionText(PIM);
  assert.match(none, rule);
  assert.match(
    none,
    /no default stop yet: ask the owner once, the ask tool with kind default-stop/,
  );
  assert.doesNotMatch(withDefault, /no default stop yet/);
  assert.match(sessionText(null), rule);
});

test("savedStop (#278): the open flow's saved stop, else a Done flow's; none or no stop id is null", () => {
  /** @param {string} status @param {unknown} howFar @returns {Task} */
  const flow = (status, howFar) => /** @type {Task} */ (/** @type {unknown} */ ({ id: `f${status}`, kind: "flow", title: "#7 · x", status, owner: "agent", created: "x", flow: { issue: "7", at: "design", triage: 0, fix: 0, howFar } })); // prettier-ignore
  assert.equal(savedStop([flow("done", "push"), flow("in_progress", "commit")], "7"), "commit");
  assert.equal(savedStop([flow("done", "push")], "7"), "push");
  assert.equal(savedStop([flow("in_progress", "far")], "7"), null);
  assert.equal(savedStop([flow("in_progress", undefined)], "7"), null);
  assert.equal(savedStop([flow("in_progress", "push")], "8"), null);
});
