// #124 row 11: the owner's answer to a `way` / `go-live` preset task records the waysOfWorking
// block through its one writer once both have a valid answer. GAME_DIR is one temp git repo (default
// branch `master`, a `development` branch) set before the dynamic import; each test clears it.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";

// PROJECT_DIR is `<wsRoot>/app`, so a test can make it a workspace child (workspace.json in wsRoot).
const wsRoot = realpathSync(testTempDir("xeno-setup-answer-"));
const scratch = path.join(wsRoot, "app");
mkdirSync(scratch);
/** @param {string[]} args */
const git = (args) =>
  execFileSync(
    "git",
    ["-C", scratch, "-c", "user.name=test", "-c", "user.email=t@t.invalid", ...args],
    {
      stdio: "ignore",
    },
  );
git(["init", "-q", "-b", "master"]);
git(["commit", "-q", "--allow-empty", "-m", "root"]);
git(["branch", "development"]);
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { REFUSAL } = await import("./flow-task.js");
const { makeTaskTool } = await import("../../mcp-tools/task-tool.js");
const { checkHowFar } = await import("../../cli/issuekit-record.js");
const { SETUP_QUESTIONS, developConfirmOption, readWaysOfWorking, writeWaysOfWorking } =
  await import("../../../lib/ways-of-working.js");
const { asked, meant } = await import("./question-test-support.js");

/** @typedef {import("../../../lib/types.js").Task} Task */

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  rmSync(path.join(wsRoot, ".xenomoon"), { recursive: true, force: true });
});

/** Make PROJECT_DIR a child of a workspace rooted at wsRoot. */
function bindAsChild() {
  mkdirSync(path.join(wsRoot, ".xenomoon"), { recursive: true });
  const repos = [{ name: "app", path: "app", remote: "git@github.com:octo/app.git" }];
  writeFileSync(path.join(wsRoot, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
}

/** The label of a setup option. @param {"way" | "go-live"} p @param {string} id */
const label = (p, id) => SETUP_QUESTIONS[p].options.find((o) => o.id === id)?.label ?? "";

/** File a preset question and answer it the way the board does.
 * @param {"way" | "go-live"} preset @param {string} answer @param {string} [now] */
function answer(preset, answer, now = "2026-12-04T00:00:00.000Z") {
  const opts = SETUP_QUESTIONS[preset].options.map(({ label, meaning }) => ({ label, meaning }));
  const q = SETUP_QUESTIONS[preset];
  const { list } = store.addQuestion(asked({ question: q.question + now, options: opts, now, preset: { preset }, why: q.why })); // prettier-ignore
  const id = /** @type {Task} */ (list.at(-1)).id;
  const res = store.applyTaskOp({ op: "update", id, answer }, now, { by: "owner" });
  return { res, task: /** @type {Task} */ (res.list.find((t) => t.id === id)) };
}

void test("both setup answers write the block: main is the repo's default branch", () => {
  const first = answer("way", label("way", "pr-into-main"));
  assert.equal(first.task.note, undefined);
  assert.equal(readWaysOfWorking(scratch), null);
  const second = answer("go-live", label("go-live", "ci"));
  assert.deepEqual(readWaysOfWorking(scratch), {
    way: "pr-into-main",
    main: "master",
    goLive: "ci",
  });
  assert.match(second.task.note ?? "", /^Recorded: way of working "pr-into-main", main `master`/);
});

void test("pr-into-develop takes develop from the repo's branches (developDefault)", () => {
  answer("go-live", label("go-live", "none"));
  answer("way", label("way", "pr-into-develop"));
  assert.deepEqual(readWaysOfWorking(scratch), {
    way: "pr-into-develop",
    main: "master",
    develop: "development",
    goLive: "none",
  });
});

// #288: `way` words that are no option label are Other: the card closes, nothing is recorded.
void test("way words that are no option label are Other: closed with `other`, nothing recorded", () => {
  answer("go-live", label("go-live", "ci"));
  const { res, task } = answer("way", "push to main please");
  assert.equal(task.answer, undefined);
  assert.equal(task.status, "done");
  assert.equal(task.other, "push to main please");
  assert.equal(readWaysOfWorking(scratch), null);
  assert.match(task.note ?? "", /^Other: nothing was recorded or saved.*kind "way"/);
  assert.equal(res.info, task.note);
});

// A redo (ask tool) correction: the one-question `way` form never rewrites a recorded block; a
// setup kind's click (go-live) rewrites its one field through the one writer.
void test("a recorded block keeps a `way` answer; a go-live click rewrites only goLive", () => {
  const own = { way: "push-to-main", main: "master", goLive: "none" };
  assert.ok(writeWaysOfWorking(scratch, own));
  const way = answer("way", label("way", "pr-into-main")).task;
  assert.deepEqual(readWaysOfWorking(scratch), own);
  assert.match(way.note ?? "", /already records its way of working \(push-to-main/);
  const { task } = answer("go-live", label("go-live", "ci"));
  assert.deepEqual(readWaysOfWorking(scratch), { ...own, goLive: "ci" });
  assert.match(task.note ?? "", /^Recorded: .*go live "ci"/);
});

void test("the newest answered task of a preset is the one recorded", () => {
  answer("way", label("way", "push-to-main"), "2026-12-04T00:00:01.000Z");
  answer("way", label("way", "pr-into-main"), "2026-12-04T00:00:02.000Z");
  answer("go-live", label("go-live", "ci"), "2026-12-04T00:00:03.000Z");
  assert.equal(readWaysOfWorking(scratch)?.way, "pr-into-main");
});

// A workspace parent: main comes from its child repos (the manifest wins over the parent's own git).
void test("a workspace parent records its children's agreed branch; disagreeing children record nothing", () => {
  /** @param {string} name @param {string} branch */
  const child = (name, branch) => {
    const dir = path.join(scratch, ".xenomoon", name);
    mkdirSync(dir, { recursive: true });
    execFileSync("git", ["-C", dir, "init", "-q", "-b", branch], { stdio: "ignore" });
    execFileSync(
      "git",
      [
        "-C",
        dir,
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t.invalid",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "r",
      ],
      { stdio: "ignore" },
    );
    // trunk is neither main nor master: only origin/HEAD names it the default
    execFileSync("git", ["-C", dir, "update-ref", `refs/remotes/origin/${branch}`, "HEAD"]);
    execFileSync("git", [
      "-C",
      dir,
      "symbolic-ref",
      "refs/remotes/origin/HEAD",
      `refs/remotes/origin/${branch}`,
    ]);
  };
  /** @param {string[]} names */
  const manifest = (names) => {
    writeFileSync(
      path.join(scratch, ".xenomoon", "workspace.json"),
      JSON.stringify({
        version: 1,
        repos: names.map((n) => ({ name: n, path: `.xenomoon/${n}`, remote: `git@x:${n}.git` })),
      }),
    );
  };
  child("api", "trunk");
  child("web", "trunk");
  child("ops", "main");
  manifest(["api", "ops"]);
  answer("way", label("way", "push-to-main"), "2026-12-04T00:00:01.000Z");
  const split = answer("go-live", label("go-live", "none"), "2026-12-04T00:00:02.000Z");
  assert.equal(readWaysOfWorking(scratch), null);
  assert.match(split.task.note ?? "", /^Not recorded: .*children disagree .*api=trunk, ops=main/);
  manifest(["api", "web"]);
  const agreed = answer("go-live", label("go-live", "none"), "2026-12-04T00:00:03.000Z");
  assert.equal(readWaysOfWorking(scratch)?.main, "trunk");
  assert.match(agreed.task.note ?? "", /^Recorded: .*main `trunk`/);
});

void test("no origin/HEAD and neither main nor master: nothing recorded, the note names set-head", () => {
  git(["branch", "-m", "master", "feat/x"]);
  try {
    answer("way", label("way", "push-to-main"), "2026-12-04T00:00:01.000Z");
    const { task } = answer("go-live", label("go-live", "none"), "2026-12-04T00:00:02.000Z");
    assert.equal(readWaysOfWorking(scratch), null);
    assert.match(task.note ?? "", /^Not recorded: .*git remote set-head origin --auto/);
  } finally {
    git(["branch", "-m", "feat/x", "master"]);
  }
});

// #124 fix round 1: a preset question and its answer are the owner's; the agent's tasks tool
// can neither remove nor update one (an older answer would become the newest), free ones it can.
void test("the tasks tool refuses remove/update of a preset question; the owner's board path works", async () => {
  const tool = makeTaskTool(() => {});
  /** @param {Record<string, unknown>} input */
  const agent = async (input) => {
    const out = /** @type {{ content: { text: string }[] }} */ (
      await tool.handler(/** @type {never} */ ({ _by: "main", ...input }), {})
    );
    return out.content[0]?.text ?? "";
  };
  const { task } = answer("way", label("way", "push-to-main"));
  for (const op of [{ op: "remove" }, { op: "update", status: "pending", title: "x" }]) {
    const text = await agent({ ...op, id: task.id });
    assert.match(
      text,
      /refused: .*preset question \("way"\).*ask again with the ask tool, kind "way"/,
    );
    assert.deepEqual(
      store.readTasks().find((t) => t.id === task.id),
      task,
    );
  }
  const owner = store.applyTaskOp({ op: "remove", id: task.id }, "2026-12-04T00:00:09.000Z", {
    by: "owner",
  });
  assert.equal(owner.error, undefined);
  assert.equal(
    owner.list.find((t) => t.id === task.id),
    undefined,
  );
  const free = store.addQuestion(asked({ question: "free?", options: [], now: "2026-12-04T00:00:10.000Z" })).list; // prettier-ignore
  const freeId = /** @type {Task} */ (free.at(-1)).id;
  assert.doesNotMatch(await agent({ op: "update", id: freeId, title: "renamed" }), REFUSAL);
  assert.equal(store.readTasks().find((t) => t.id === freeId)?.title, "renamed");
  assert.doesNotMatch(await agent({ op: "remove", id: freeId }), REFUSAL);
  assert.equal(
    store.readTasks().find((t) => t.id === freeId),
    undefined,
  );
});

test("child-bound session: the ask answer lands on the workspace root's board, the one the contract reads", () => {
  bindAsChild();
  const now = "2026-12-04T00:00:11.000Z";
  const opts = meant(["pull request opened", "merged", "go live"]);
  const { list } = store.addQuestion(asked({ question: "How far?", options: opts, now, preset: { preset: "how-far", repo: "octo/app", issue: 7 } })); // prettier-ignore
  const id = /** @type {Task} */ (list.at(-1)).id;
  store.applyTaskOp({ op: "update", id, answer: "merged" }, now, { by: "owner" });
  assert.equal(existsSync(path.join(wsRoot, ".xenomoon", "tasks.json")), true);
  assert.equal(existsSync(path.join(scratch, ".xenomoon", "tasks.json")), false);
  assert.doesNotThrow(() => {
    checkHowFar({ howFar: "merged" }, "octo/app", "7", scratch);
  });
});

test("a repo key's How far answer (issue x#12, kept with its home) satisfies the contract recorded for that key", async () => {
  const { setIssueHome } = await import("../../cli/issuekit-lib.js");
  const now = "2026-12-04T00:00:11.500Z";
  const opts = meant(["pull request opened", "merged", "go live"]);
  const { list } = store.addQuestion(asked({ question: "How far?", options: opts, now, preset: { preset: "how-far", repo: "acme/x", issue: "x#12" } })); // prettier-ignore
  store.applyTaskOp({ op: "update", id: /** @type {Task} */ (list.at(-1)).id, answer: "merged" }, now, { by: "owner" }); // prettier-ignore
  setIssueHome("acme/x", "x#12"); // what enterVerbIssue sets; cmdRecord hands checkHowFar "12"
  try {
    assert.doesNotThrow(() => {
      checkHowFar({ howFar: "merged" }, "acme/x", "12", scratch);
    });
  } finally {
    setIssueHome(null);
  }
});

test("child-bound session: a board left in the child is read with the owner board and moved aside on the first write", () => {
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  const old = { id: "old1", title: "kept", owner: "user", status: "pending", created: "2026-12-01T00:00:00.000Z" }; // prettier-ignore
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify([old]));
  bindAsChild();
  assert.deepEqual(
    store.readTasks().map((t) => t.id),
    ["old1"],
  );
  store.addQuestion(asked({ question: "next?", options: [], now: "2026-12-04T00:00:12.000Z" }));
  const board = readFileSync(path.join(wsRoot, ".xenomoon", "tasks.json"), "utf8");
  assert.match(board, /"id": "old1"/);
  assert.equal(existsSync(path.join(scratch, ".xenomoon", "tasks.json")), false);
  assert.equal(existsSync(path.join(scratch, ".xenomoon", "tasks.json.merged")), true);
  assert.equal(store.readTasks().filter((t) => t.id === "old1").length, 1);
});

test("single-repo session: the board stays the project's own", () => {
  store.addQuestion(asked({ question: "solo?", options: [], now: "2026-12-04T00:00:13.000Z" }));
  assert.equal(existsSync(path.join(scratch, ".xenomoon", "tasks.json")), true);
  assert.equal(existsSync(path.join(wsRoot, ".xenomoon", "tasks.json")), false);
});

// #151 row 9: the setup kinds develop, branches, worktree, default-stop, go-live; typed words.
/** @typedef {"develop" | "branches" | "worktree" | "default-stop" | "go-live"} Kind */
/** The label of a #151 setup option. @param {Kind} k @param {string} id */
const lab = (k, id) => SETUP_QUESTIONS[k].options.find((o) => o.id === id)?.label ?? "";

/** File a setup question (same title → the same open task) and answer it as the board does.
 * @param {Kind} kind @param {string} text @param {string} [now] */
function say(kind, text, now = "2026-12-09T00:00:00.000Z") {
  const opts = SETUP_QUESTIONS[kind].options.map(({ label, meaning }) => ({ label, meaning }));
  const q = SETUP_QUESTIONS[kind];
  const { list } = store.addQuestion(asked({ question: q.question, options: opts, now, preset: { preset: kind }, why: q.why })); // prettier-ignore
  const id = /** @type {Task} */ (list.filter((t) => t.preset === kind).at(-1)).id;
  const res = store.applyTaskOp({ op: "update", id, answer: text }, now, { by: "owner" });
  return { res, task: /** @type {Task} */ (res.list.find((t) => t.id === id)) };
}

/** Click the route kinds before default-stop: main only, feature branches, no worktrees, CI. */
function clickRoute() {
  for (const [k, id] of /** @type {[Kind, string][]} */ ([
    ["develop", "main-only"],
    ["branches", "yes"],
    ["worktree", "no"],
    ["go-live", "ci"],
  ])) {
    const { task } = say(k, lab(k, id));
    assert.equal(task.note, undefined, k);
    assert.equal(readWaysOfWorking(scratch), null, k);
  }
}

const OWN = "none. feat branch. commit. I'll push and create the PR";

void test("setup kinds by click: the last one writes the whole block once", () => {
  clickRoute();
  const { task, res } = say("default-stop", lab("default-stop", "pr"));
  assert.deepEqual(readWaysOfWorking(scratch), {
    way: "pr-into-main",
    main: "master",
    goLive: "ci",
    worktree: false,
    defaultStop: "pr",
  });
  assert.match(task.note ?? "", /^Recorded: way of working "pr-into-main".*default stop "pr"/);
  assert.equal(res.info, task.note);
  assert.equal(task.answer, lab("default-stop", "pr"));
});

// #151 fix, #288: a typed name is never recorded; a typed "none" must not become develop branch `none`.
void test("a typed develop name is Other, nothing written; the confirm click on the re-ask records it", () => {
  const none = say("develop", "none");
  assert.equal(none.task.answer, undefined);
  assert.equal(none.task.status, "done");
  assert.equal(none.task.other, "none");
  assert.match(none.task.note ?? "", /^Other: nothing was recorded/);
  assert.equal(readWaysOfWorking(scratch), null);
  // The agent asks again with the confirm option (the ask tool adds it); its click records.
  const confirm = /** @type {{ label: string, meaning: string }} */ (developConfirmOption("staging", "master")); // prettier-ignore
  const opts = SETUP_QUESTIONS.develop.options.map(({ label, meaning }) => ({ label, meaning }));
  const asked2 = store.addQuestion(asked({ question: SETUP_QUESTIONS.develop.question, options: [{ label: confirm.label, meaning: confirm.meaning }, ...opts], now: "2026-12-09T00:00:00.000Z", preset: { preset: "develop" }, why: SETUP_QUESTIONS.develop.why })); // prettier-ignore
  const again = /** @type {Task} */ (asked2.list.at(-1)).id;
  assert.notEqual(again, none.task.id, "a new question: Other closed the first");
  const res = store.applyTaskOp({ op: "update", id: again, answer: confirm.label }, "2026-12-09T00:00:00.000Z", { by: "owner" }); // prettier-ignore
  const dev = { task: /** @type {Task} */ (res.list.find((t) => t.id === again)) };
  assert.equal(dev.task.status, "done");
  assert.equal(dev.task.note, undefined);
  say("worktree", lab("worktree", "yes"));
  say("go-live", lab("go-live", "none"));
  say("default-stop", lab("default-stop", "merged"));
  assert.deepEqual(readWaysOfWorking(scratch), {
    way: "pr-into-develop",
    main: "master",
    develop: "staging",
    goLive: "none",
    defaultStop: "merged",
  });
});

void test("typed words that are no option are Other: the question closes, nothing is written (#288)", () => {
  clickRoute();
  const { task, res } = say("default-stop", OWN);
  assert.equal(task.answer, undefined);
  assert.equal(task.status, "done");
  assert.equal(readWaysOfWorking(scratch), null);
  assert.equal(task.other, OWN);
  assert.match(task.note ?? "", /^Other: nothing was recorded or saved.*kind "default-stop"/);
  assert.equal(res.info, task.note);
});

void test("the click on the question asked again after Other records it; the Other card keeps his words", () => {
  clickRoute();
  const closed = say("default-stop", OWN).task;
  const { task } = say("default-stop", lab("default-stop", "commit"));
  assert.notEqual(task.id, closed.id);
  assert.equal(task.status, "done");
  assert.equal(readWaysOfWorking(scratch)?.defaultStop, "commit");
  assert.match(task.note ?? "", /^Recorded:/);
  assert.equal(store.readTasks().find((t) => t.id === closed.id)?.other, OWN);
});

void test("on every setup kind, Other with a typed option label saves nothing (#288)", () => {
  for (const [k, id] of /** @type {[Kind, string][]} */ ([
    ["develop", "main-only"],
    ["branches", "yes"],
    ["worktree", "no"],
    ["go-live", "ci"],
    ["default-stop", "pr"],
  ])) {
    const opts = SETUP_QUESTIONS[k].options.map(({ label, meaning }) => ({ label, meaning }));
    const q = SETUP_QUESTIONS[k];
    const { list } = store.addQuestion(asked({ question: q.question, options: opts, now: "2026-12-09T00:00:00.000Z", preset: { preset: k }, why: q.why })); // prettier-ignore
    const qid = /** @type {Task} */ (list.filter((t) => t.preset === k).at(-1)).id;
    const res = store.applyTaskOp({ op: "update", id: qid, answer: lab(k, id), typed: true }, "2026-12-09T00:00:00.000Z", { by: "owner" }); // prettier-ignore
    const task = res.list.find((t) => t.id === qid);
    assert.equal(task?.answer, undefined, k);
    assert.equal(task?.other, lab(k, id), k);
  }
  assert.equal(readWaysOfWorking(scratch), null, "no setting saved");
});

void test("a default-stop off the answered route is kept as words, not recorded", () => {
  say("develop", lab("develop", "main-only"));
  say("branches", lab("branches", "no"));
  say("go-live", lab("go-live", "none"));
  const { task } = say("default-stop", lab("default-stop", "pr"));
  assert.equal(task.answer, undefined);
  assert.equal(readWaysOfWorking(scratch), null);
  say("default-stop", lab("default-stop", "push"));
  assert.deepEqual(readWaysOfWorking(scratch), {
    way: "push-to-main",
    main: "master",
    goLive: "none",
    defaultStop: "push",
  });
});

// #288: go-live typed words are Other like the other kinds; the click on the re-ask records.
void test("go-live typed words are Other, the go-live click on the re-ask records the block", () => {
  say("develop", lab("develop", "main-only"));
  say("branches", lab("branches", "no"));
  say("default-stop", lab("default-stop", "push"));
  const typed = say("go-live", "we deploy by hand").task;
  assert.equal(typed.answer, undefined);
  assert.equal(typed.status, "done");
  assert.equal(readWaysOfWorking(scratch), null);
  assert.equal(typed.other, "we deploy by hand");
  assert.match(typed.note ?? "", /^Other: .*kind "go-live"/);
  const { task } = say("go-live", lab("go-live", "none"));
  assert.notEqual(task.id, typed.id);
  assert.equal(readWaysOfWorking(scratch)?.goLive, "none");
  assert.match(task.note ?? "", /^Recorded:/);
});

// #278: on a set-up project a default-stop click is read against the recorded route.
/** Answer a default-stop question offering every stop label, go live included, as the board does.
 * @param {string} text @param {string} [now] */
function sayStop(text, now = "2026-12-26T00:00:00.000Z") {
  const opts = meant(["no commit", "commit", "push", "pull request opened", "merged", "go live"]);
  const q = SETUP_QUESTIONS["default-stop"];
  const { list } = store.addQuestion(asked({ question: q.question, options: opts, now, preset: { preset: "default-stop" }, why: q.why })); // prettier-ignore
  const id = /** @type {Task} */ (list.filter((t) => t.preset === "default-stop").at(-1)).id;
  const res = store.applyTaskOp({ op: "update", id, answer: text }, now, { by: "owner" });
  return /** @type {Task} */ (res.list.find((t) => t.id === id));
}

void test("a set-up project with CI and no default: the go live click records defaultStop live", () => {
  const own = { way: "pr-into-main", main: "master", goLive: "ci" };
  assert.ok(writeWaysOfWorking(scratch, own));
  const task = sayStop("go live");
  assert.equal(task.status, "done");
  assert.deepEqual(readWaysOfWorking(scratch), { ...own, defaultStop: "live" });
  assert.match(task.note ?? "", /^Recorded: .*default stop "live"/);
});

void test("a set-up project: a default-stop click off its recorded route is kept as words", () => {
  const own = { way: "push-to-main", main: "master", goLive: "none" };
  assert.ok(writeWaysOfWorking(scratch, own));
  for (const text of ["go live", "pull request opened"]) {
    const task = sayStop(text);
    assert.equal(task.answer, undefined, text);
    assert.deepEqual(readWaysOfWorking(scratch), own, text);
  }
  // Pair: a stop on the route records.
  sayStop("commit");
  assert.equal(readWaysOfWorking(scratch)?.defaultStop, "commit");
});

void test("a go-live correction drops the default and reopens the default-stop question", () => {
  assert.ok(writeWaysOfWorking(scratch, { way: "pr-into-main", main: "master", goLive: "ci" }));
  const stop = sayStop("go live");
  const { res } = say("go-live", lab("go-live", "none"));
  assert.deepEqual(readWaysOfWorking(scratch), { way: "pr-into-main", main: "master", goLive: "none" }); // prettier-ignore
  const reopened = res.list.find((t) => t.id === stop.id);
  assert.equal(reopened?.status, "pending");
  assert.equal(reopened?.answer, undefined);
  assert.match(res.info ?? "", /Reopened: the route changed/);
});

void test("in the first setup a go-live click reopens nothing: default-stop stays answered", () => {
  say("develop", lab("develop", "main-only"));
  say("branches", lab("branches", "no"));
  const stop = say("default-stop", lab("default-stop", "push")).task;
  const { res } = say("go-live", lab("go-live", "none"));
  assert.equal(res.list.find((t) => t.id === stop.id)?.status, "done");
  assert.equal(readWaysOfWorking(scratch)?.defaultStop, "push");
});

void test("with a recorded block, each setup kind's click rewrites its one field (a correction)", () => {
  const own = { way: "push-to-main", main: "master", goLive: "none" };
  assert.ok(writeWaysOfWorking(scratch, own));
  say("develop", lab("develop", "main-only"));
  assert.deepEqual(readWaysOfWorking(scratch), own, "main only under push-to-main: no change");
  say("branches", lab("branches", "yes"));
  assert.equal(readWaysOfWorking(scratch)?.way, "pr-into-main");
  say("worktree", lab("worktree", "no"));
  say("go-live", lab("go-live", "ci"));
  const { task } = say("default-stop", lab("default-stop", "pr"));
  const want = { way: "pr-into-main", main: "master", goLive: "ci", worktree: false, defaultStop: "pr" }; // prettier-ignore
  assert.deepEqual(readWaysOfWorking(scratch), want);
  assert.match(task.note ?? "", /^Recorded: way of working "pr-into-main", main `master`/);
});
