// #124 row 11: the owner's answer to a `way` / `go-live` preset task records the waysOfWorking
// block through its one writer once both have a valid answer. GAME_DIR is one temp git repo (default
// branch `master`, a `development` branch) set before the dynamic import; each test clears it.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// PROJECT_DIR is `<wsRoot>/app`, so a test can make it a workspace child (workspace.json in wsRoot).
const wsRoot = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-setup-answer-")));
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
const { SETUP_QUESTIONS, readWaysOfWorking, writeWaysOfWorking } =
  await import("../../../lib/ways-of-working.js");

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
  const list = store.addQuestion(SETUP_QUESTIONS[preset].question + now, opts, "main", now, {
    preset,
  });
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

void test("an answer that is no option label is kept, not recorded, and the note says why", () => {
  answer("go-live", label("go-live", "ci"));
  const { res, task } = answer("way", "push to main please");
  assert.equal(task.answer, "push to main please");
  assert.equal(task.status, "done");
  assert.equal(readWaysOfWorking(scratch), null);
  assert.match(task.note ?? "", /^Not recorded: the answer is not one of the options/);
  assert.equal(res.info, task.note);
});

void test("an existing block is never overwritten by an answer", () => {
  const own = { way: "push-to-main", main: "master", goLive: "none" };
  assert.ok(writeWaysOfWorking(scratch, own));
  answer("way", label("way", "pr-into-main"));
  const { task } = answer("go-live", label("go-live", "ci"));
  assert.deepEqual(readWaysOfWorking(scratch), own);
  assert.match(task.note ?? "", /already records its way of working \(push-to-main/);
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

void test("a re-answer with no outcome yet drops the earlier answer's note", () => {
  const { task } = answer("way", "push to main please");
  assert.match(task.note ?? "", /^Not recorded/);
  const res = store.applyTaskOp(
    { op: "update", id: task.id, answer: label("way", "push-to-main") },
    "2026-12-04T00:00:01.000Z",
    { by: "owner" },
  );
  assert.equal(res.list.find((t) => t.id === task.id)?.note, undefined);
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
  const free = store.addQuestion("free?", [], "main", "2026-12-04T00:00:10.000Z");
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
  const opts = ["pull request opened", "merged", "go live"].map((label) => ({ label }));
  const list = store.addQuestion("How far?", opts, "main", now, { preset: "how-far", repo: "octo/app", issue: 7 }); // prettier-ignore
  const id = /** @type {Task} */ (list.at(-1)).id;
  store.applyTaskOp({ op: "update", id, answer: "merged" }, now, { by: "owner" });
  assert.equal(existsSync(path.join(wsRoot, ".xenomoon", "tasks.json")), true);
  assert.equal(existsSync(path.join(scratch, ".xenomoon", "tasks.json")), false);
  assert.doesNotThrow(() => {
    checkHowFar({ howFar: "merged" }, "octo/app", "7", scratch);
  });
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
  store.addQuestion("next?", [], "main", "2026-12-04T00:00:12.000Z");
  const board = readFileSync(path.join(wsRoot, ".xenomoon", "tasks.json"), "utf8");
  assert.match(board, /"id": "old1"/);
  assert.equal(existsSync(path.join(scratch, ".xenomoon", "tasks.json")), false);
  assert.equal(existsSync(path.join(scratch, ".xenomoon", "tasks.json.merged")), true);
  assert.equal(store.readTasks().filter((t) => t.id === "old1").length, 1);
});

test("single-repo session: the board stays the project's own", () => {
  store.addQuestion("solo?", [], "main", "2026-12-04T00:00:13.000Z");
  assert.equal(existsSync(path.join(scratch, ".xenomoon", "tasks.json")), true);
  assert.equal(existsSync(path.join(wsRoot, ".xenomoon", "tasks.json")), false);
});
