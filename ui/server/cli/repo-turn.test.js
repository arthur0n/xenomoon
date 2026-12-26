// The repo's turn (#271): commits and publishes in one repo go one after the other; other repos
// never wait. The clock, the sleep and the pid check are fakes, so no test really waits; the shared
// git folder is a temp folder, or a real temp repo where the worktrees are the point.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { COMMIT_WAIT_MS, TURN_FILE, commonGitDir, withTurn, withTurnSync } from "./repo-turn.js";
import { cmdCommit } from "./issuekit-commit.js";
import { run } from "./issuekit-lib.js";
import { mergePart } from "../mcp-tools/publish-parts.pr.js";
import { io } from "../mcp-tools/publish-parts.io.js";

/** A temp folder standing for a repo's shared git folder, removed after `fn`.
 * @param {(dir: string) => unknown} fn */
async function inTemp(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), "repo-turn-"));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @param {string} dir */
const lockOf = (dir) => path.join(dir, TURN_FILE);
/** @param {string} dir @param {number} pid @param {string} issue */
const holdAs = (dir, pid, issue) => {
  writeFileSync(lockOf(dir), JSON.stringify({ pid, issue, what: "commit", since: "t0" }));
};
const tick = () => new Promise((r) => void setImmediate(r));

test("repo turn: the second taker in one repo runs only after the first gave the turn back", () =>
  inTemp(async (dir) => {
    /** @type {string[]} */
    const order = [];
    /** @type {() => void} */
    let letGo = () => {};
    const gate = new Promise((r) => {
      letGo = () => {
        r(undefined);
      };
    });
    const a = withTurn("/a", { issue: "1", what: "push" }, async () => {
      order.push("1 in");
      await gate;
      order.push("1 out");
    }, { gitDir: () => dir }); // prettier-ignore
    /** @type {string[]} */
    const seen = [];
    const sleep = async () => {
      if (seen.length === 3) letGo();
      await tick();
    };
    const b = withTurn("/b", { issue: "2", what: "merge" }, async () => {
      order.push("2 in");
      letGo(); // a second taker let in early must not leave the first waiting forever
    }, { gitDir: () => dir, sleep, onWait: (h) => void seen.push(h.issue) }); // prettier-ignore
    await Promise.all([a, b]);
    assert.deepEqual(order, ["1 in", "1 out", "2 in"]);
    assert.equal(seen[0], "1");
    assert.equal(existsSync(lockOf(dir)), false);
  }));

test("repo turn: two worktrees of one repo share the lock; a commit in the other waits 90 s and is refused naming the holder", () =>
  inTemp((dir) => {
    const main = path.join(dir, "main");
    const wt = path.join(dir, "wt");
    run("git", ["init", "-q", main]);
    run("git", ["-C", main, "-c", "user.email=t@example.invalid", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base"]); // prettier-ignore
    run("git", ["-C", main, "worktree", "add", "-q", wt]);
    assert.equal(commonGitDir(wt), commonGitDir(main));
    let clock = 0;
    let ran = false;
    withTurnSync(main, { issue: "12", what: "commit" }, () => {
      assert.throws(
        () => {
          withTurnSync(wt, { issue: "13", what: "commit" }, () => {
            ran = true;
          }, { now: () => clock, sleep: (ms) => void (clock += ms) }); // prettier-ignore
        },
        (/** @type {Error} */ e) => /#12 \(commit, since .*\) holds its turn/.test(e.message) && /90 s/.test(e.message) && /Nothing was committed/.test(e.message), // prettier-ignore
      );
    });
    assert.equal(ran, false);
    assert.equal(clock, COMMIT_WAIT_MS);
    assert.equal(existsSync(path.join(commonGitDir(main), TURN_FILE)), false);
  }));

test("repo turn: a taker in another repo never waits", () =>
  inTemp((dir) => {
    holdAs(dir, process.pid, "1");
    const other = path.join(dir, "other-git");
    mkdirSync(other);
    let slept = 0;
    let ran = false;
    withTurnSync("/other", { issue: "2", what: "commit" }, () => {
      ran = true;
    }, { gitDir: () => other, sleep: () => void slept++, now: () => slept * COMMIT_WAIT_MS }); // prettier-ignore
    assert.deepEqual([ran, slept], [true, 0]);
  }));

test("repo turn: a dead holder's lock is taken at once and given back after", () =>
  inTemp((dir) => {
    holdAs(dir, 424242, "1");
    let slept = 0;
    /** @type {string} */
    let during = "";
    withTurnSync("/r", { issue: "2", what: "commit" }, () => {
      during = readFileSync(lockOf(dir), "utf8");
    }, { gitDir: () => dir, alive: (pid) => pid !== 424242, sleep: () => void slept++, now: () => slept * COMMIT_WAIT_MS }); // prettier-ignore
    assert.equal(slept, 0);
    assert.match(during, /"issue":"2"/);
    assert.equal(existsSync(lockOf(dir)), false);
  }));

test("repo turn: the turn is given back when the work throws, sync and async", () =>
  inTemp(async (dir) => {
    assert.throws(() => withTurnSync("/r", { issue: "1", what: "commit" }, () => { throw new Error("boom"); }, { gitDir: () => dir }), /boom/); // prettier-ignore
    assert.equal(existsSync(lockOf(dir)), false);
    await assert.rejects(withTurn("/r", { issue: "1", what: "push" }, async () => { throw new Error("bang"); }, { gitDir: () => dir }), /bang/); // prettier-ignore
    assert.equal(existsSync(lockOf(dir)), false);
  }));

test("repo turn: issuekit commit is refused while another holds the turn, and gives the turn back after its commit", () =>
  inTemp((dir) => {
    run("git", ["init", "-q", dir]);
    for (const [k, v] of [
      ["user.email", "t@example.invalid"],
      ["user.name", "t"],
      ["commit.gpgsign", "false"],
      ["core.hooksPath", ".git/hooks"],
    ])
      run("git", ["-C", dir, "config", String(k), String(v)]);
    writeFileSync(path.join(dir, "a.js"), "a\n");
    run("git", ["-C", dir, "add", "-A"]);
    const gitDir = commonGitDir(dir);
    const before = process.cwd();
    const log = console.log;
    console.log = () => {};
    let clock = 0;
    const commit = () => {
      cmdCommit("5", { repo: "o/r", m: "fix: a (#5)" }, {
        folderRepo: () => ({ repo: "o/r", err: "" }),
        askGate: () => ({ decision: "allow", reason: "" }),
        gh: () => ({ status: 0, out: "", err: "" }),
        turn: { now: () => clock, sleep: (ms) => void (clock += ms) },
      }); // prettier-ignore
    };
    process.chdir(dir);
    try {
      holdAs(gitDir, process.pid, "9");
      assert.throws(commit, /#9 \(commit, since t0, pid \d+\) holds its turn/);
      assert.equal(run("git", ["-C", dir, "rev-parse", "--verify", "-q", "HEAD"], { allowFail: true }).out, ""); // prettier-ignore
      rmSync(path.join(gitDir, TURN_FILE));
      commit();
    } finally {
      console.log = log;
      process.chdir(before);
    }
    assert.match(run("git", ["-C", dir, "log", "-1", "--format=%s"]).out, /\(#5\)/);
    assert.equal(existsSync(path.join(gitDir, TURN_FILE)), false);
  }));

test("repo turn: a publish merge waits for the holder, naming it on its live line, then merges holding the turn", () =>
  inTemp(async (dir) => {
    holdAs(dir, process.pid, "9");
    /** @type {string[]} */
    const said = [];
    /** @type {string} */
    let during = "";
    const x = io(
      async () => {
        during = readFileSync(lockOf(dir), "utf8");
        return { code: 0, stdout: "", stderr: "" };
      },
      { turn: { gitDir: () => dir, sleep: async () => { rmSync(lockOf(dir)); } } }, // prettier-ignore
    );
    const progress = { stage() {}, done() {}, count: (/** @type {string} */ _s, /** @type {string} */ t) => void said.push(t) }; // prettier-ignore
    const ctx = { issue: "5", pr: 3, head: "abc", reviewed: { head: "abc", verdict: "pass" }, worktree: "/w", mainDir: "/m", branch: "b", projectDir: "/p", ways: null, howFar: null, progress }; // prettier-ignore
    const r = await mergePart(x).run(/** @type {import("../features/tasks/publish-chain.js").ChainCtx} */ (/** @type {unknown} */ (ctx))); // prettier-ignore
    assert.deepEqual(r, { ok: true });
    assert.match(said[0] ?? "", /waiting for the repo's turn: #9 \(commit/);
    assert.match(during, /"issue":"5","what":"publish merge"/);
    assert.equal(existsSync(lockOf(dir)), false);
  }));
