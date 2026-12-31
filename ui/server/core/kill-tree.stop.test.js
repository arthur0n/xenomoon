// The one stop signal (#345), with real processes: each place it is threaded through ends on it and
// leaves no child; the review's clone goes on SIGTERM, Ctrl-C and when its parent dies, and a next
// review deletes a clone with no process. Never the real Claude or Codex: `node -e` trees stand in.
// Every process started is killed in `after`; `xm-kt-marker` is in every command line.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { readProcs, startOf } from "./kill-tree.js";
import { defaultRun, io } from "../mcp-tools/publish-parts.io.js";
import { withTurn } from "../cli/repo-turn.js";
import { waitForRun, waitForRunId } from "../cli/ci-run.js";
import { tipDeployCheck } from "../mcp-tools/publish-parts.after.tip.js";
import { spawnClaude } from "../cli/security-review.spawn.js";
import { runTwice } from "../cli/security-review.run.js";
import { runCompanion } from "../mcp-tools/codex-tool.run.js";
import { CLONE_PREFIX, OWNER_FILE, sweepClones } from "../cli/security-review.clone.js";

const MARKER = "xm-kt-marker";
const tmp = testTempDir("xm-kt-stop-");
/** @type {number[]} */ const started = [];
after(() => {
  for (const pid of started) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // gone
    }
  }
});

/** @param {number} pid */
const alive = (pid) => readProcs().some((p) => p.pid === pid);
/** @param {number} ms */
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

/** The code of a tree whose root writes its own pid and its two children's to argv[2]. */
const TREE = `const {spawn}=require('child_process');const k=[0,1].map(()=>spawn(process.execPath,['-e','setInterval(()=>{},1e3)','${MARKER}'],{stdio:'ignore'}));setTimeout(()=>require('fs').writeFileSync(process.argv[2],JSON.stringify([process.pid,...k.map(c=>c.pid)])),100);setInterval(()=>{},1e3);`; // prettier-ignore

/** A companion stand-in: TREE plus a detached child (the shared broker, its own process group);
 * it writes [root, child, child, broker] to argv[2]. */
const COMPANION = `const {spawn}=require('child_process');const k=[0,1].map(()=>spawn(process.execPath,['-e','setInterval(()=>{},1e3)','${MARKER}'],{stdio:'ignore'}));const b=spawn(process.execPath,['-e','setInterval(()=>{},1e3)','${MARKER}'],{stdio:'ignore',detached:true});setTimeout(()=>require('fs').writeFileSync(process.argv[2],JSON.stringify([process.pid,...k.map(c=>c.pid),b.pid])),100);setInterval(()=>{},1e3);`; // prettier-ignore

let n = 0;
/** A fresh pid file. */
const pidFile = () => path.join(tmp, `pids-${n++}.json`);
/** The pids the tree wrote, once it wrote them. @param {string} file @returns {Promise<number[]>} */
async function pidsOf(file) {
  for (let i = 0; i < 150 && !existsSync(file); i++) await nap(20);
  /** @type {unknown} */ const raw = JSON.parse(readFileSync(file, "utf8"));
  const pids = /** @type {number[]} */ (raw);
  started.push(...pids);
  return pids;
}
/** @param {number[]} pids */
const noneLeft = (pids) => {
  assert.deepEqual(pids.filter(alive), [], "processes left");
};
/** Abort `c` after `ms`. @param {AbortController} c @param {number} ms */
const abortIn = (c, ms) => {
  setTimeout(() => {
    c.abort();
  }, ms);
};

describe("the one stop signal (#345)", () => {
  it(
    "defaultRun: the stop ends the whole tree and answers stopped, not a time limit",
    { timeout: 5000 },
    async () => {
      const c = new AbortController();
      const file = pidFile();
      const p = defaultRun(process.execPath, ["-e", TREE, MARKER, file], { cwd: tmp, signal: c.signal }); // prettier-ignore
      const pids = await pidsOf(file);
      c.abort();
      const r = await p;
      assert.equal(r.stopped, true);
      assert.notEqual(r.timedOut, true);
      noneLeft(pids);
    },
  );
});

describe("defaultRun's process group (#345)", () => {
  it(
    "defaultRun: a grandchild whose parent exited before the stop is ended too (its own process group, B1)",
    { timeout: 5000 },
    async () => {
      const c = new AbortController();
      const file = pidFile();
      const mid = `const g=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1e3)','${MARKER}'],{stdio:'ignore'});require('fs').writeFileSync(process.argv[2],JSON.stringify([g.pid]));process.exit(0);`; // prettier-ignore
      const root = `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(mid)},'${MARKER}',process.argv[2]],{stdio:'ignore'});setInterval(()=>{},1e3);`; // prettier-ignore
      const p = defaultRun(process.execPath, ["-e", root, MARKER, file], { cwd: tmp, signal: c.signal }); // prettier-ignore
      const pids = await pidsOf(file);
      await nap(100); // the middle process has exited: the grandchild hangs under pid 1
      c.abort();
      await p;
      noneLeft(pids);
    },
  );

  it(
    "defaultRun: the root already ended, a grandchild in its group holds the output pipe → the stop ends it and the run answers (R2)",
    { timeout: 5000 },
    async () => {
      const c = new AbortController();
      const file = pidFile();
      const root = `const g=require('child_process').spawn(process.execPath,['-e','setInterval(()=>{},1e3)','${MARKER}'],{stdio:['ignore','inherit','ignore']});require('fs').writeFileSync(process.argv[2],JSON.stringify([g.pid]));process.exit(0);`; // prettier-ignore
      const p = defaultRun(process.execPath, ["-e", root, MARKER, file], { cwd: tmp, signal: c.signal }); // prettier-ignore
      const pids = await pidsOf(file);
      await nap(100); // the root has exited; `close` waits for the grandchild's pipe
      c.abort();
      const r = await p;
      assert.equal(r.stopped, true);
      noneLeft(pids);
    },
  );
});

describe("the one stop signal: waits (#345)", () => {
  it("io: a stopped publish's run never starts, and its sleep ends at once", async () => {
    const c = new AbortController();
    c.abort();
    const x = io(defaultRun, { signal: c.signal });
    const t0 = Date.now();
    await x.sleep(10_000);
    const r = await x.run(process.execPath, ["-e", "", MARKER], { cwd: tmp });
    assert.equal(r.stopped, true);
    assert.equal(x.stopped(), true);
    assert.ok(Date.now() - t0 < 500);
  });

  it("withTurn: a stop ends the wait for a held turn, and fn never runs", async () => {
    const dir = path.join(tmp, "git");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "xenomoon-turn.lock"), JSON.stringify({ pid: 1, issue: "5", what: "x", since: "now" })); // prettier-ignore
    const c = new AbortController();
    let ran = false;
    abortIn(c, 50);
    const t0 = Date.now();
    await assert.rejects(
      withTurn(tmp, { issue: 5, what: "push" }, async () => { ran = true; }, { gitDir: () => dir, alive: () => true, signal: c.signal }), // prettier-ignore
      /stopped/,
    );
    assert.equal(ran, false);
    assert.ok(Date.now() - t0 < 400, "the poll's sleep is cut short");
  });

  it("waitForRunId: a stop ends the wait with its own answer, not the time limit", async () => {
    const c = new AbortController();
    abortIn(c, 50);
    const gh = () => JSON.stringify({ databaseId: 1, status: "in_progress", url: "u" });
    const t0 = Date.now();
    const v = await waitForRunId({ repo: "acme/x", id: 1 }, { pollMs: 10_000 }, { gh, signal: c.signal }); // prettier-ignore
    assert.equal(v.state === "undecided" && v.reason, "stopped");
    assert.ok(Date.now() - t0 < 500);
  });

  it(
    "spawnClaude: the stop ends the whole tree and answers stopped",
    { timeout: 5000 },
    async () => {
      const c = new AbortController();
      const file = pidFile();
      const p = spawnClaude({ args: ["-e", TREE, MARKER, file], env: { PATH: process.env.PATH ?? "" }, cwd: tmp, signal: c.signal }, 5000, process.execPath); // prettier-ignore
      const pids = await pidsOf(file);
      c.abort();
      const r = await p;
      assert.equal(r.stopped, true);
      noneLeft(pids);
    },
  );

  it("spawnClaude: its time limit ends the whole tree, not Claude alone", async () => {
    const file = pidFile();
    const r = await spawnClaude({ args: ["-e", TREE, MARKER, file], env: { PATH: process.env.PATH ?? "" }, cwd: tmp, ms: 400 }, 2000, process.execPath); // prettier-ignore
    const pids = await pidsOf(file);
    assert.match(String(r.error), /stopped after/);
    await nap(100);
    noneLeft(pids);
  });
});

describe("the deploy wait stops (#345)", () => {
  it(
    "tipDeployCheck: the publish's stop reaches waitForRun, which ends with its own answer",
    { timeout: 3000 },
    async () => {
      const sha = "a".repeat(40);
      const c = new AbortController();
      /** @type {import("../mcp-tools/publish-parts.io.js").Run} */
      const run = async () => ({ code: 1, stdout: "", stderr: `deploy-check ✗ deploy.yml on main: no run for the tip commit ${sha}` }); // prettier-ignore
      const x = io(run, { signal: c.signal });
      const gh = () =>
        JSON.stringify([{ databaseId: 1, headSha: sha, status: "in_progress", url: "u" }]);
      /** @type {typeof waitForRun} */
      const wait = (q, _l, deps) => waitForRun(q, { pollMs: 10_000 }, { ...deps, gh });
      abortIn(c, 50);
      const t0 = Date.now();
      const ctx = /** @type {import("../mcp-tools/publish-parts.io.js").PublishCtx} */ ({ issue: 5, repo: "acme/x", mainDir: tmp, projectDir: tmp, worktree: tmp, branch: "main", ways: null, howFar: "live" }); // prettier-ignore
      const r = await tipDeployCheck(x, { waitForRun: wait, ciLimits: {} }, ctx);
      assert.equal("blocked" in r ? r.blocked : "", "deploy-stopped");
      assert.ok(Date.now() - t0 < 500);
    },
  );
});

describe("the reviewers stop (#345)", () => {
  it("runTwice: a stopped run is not run again and keeps no file", async () => {
    const c = new AbortController();
    let calls = 0;
    const runClaude = async () => {
      calls++;
      c.abort();
      return { code: null, stdout: "", stopped: true };
    };
    const deps = { git: () => ({ status: 0, out: "", err: "" }), runClaude, env: {}, signal: c.signal }; // prettier-ignore
    const comp = { commit: "a".repeat(40), target: "main", targetCommit: "b".repeat(40), base: "c".repeat(40), gitDir: path.join(tmp, "nogit") }; // prettier-ignore
    const v = await runTwice(deps, comp, "the change", { args: [], env: {}, cwd: tmp }, { diffLines: 1, big: false, cloneDir: tmp }); // prettier-ignore
    assert.equal(calls, 1);
    assert.equal(v.ok, false);
    assert.match(v.ok ? "" : v.why, /stopped/);
    assert.equal(existsSync(path.join(tmp, "nogit")), false);
  });

  // The companion's cancel (codex-companion.mjs `cancel [job-id]`) answers 0, or 1 as a companion
  // without the verb would: either way the tree is ended after it, and the detached broker stays.
  for (const exit of [0, 1]) {
    it(
      `runCompanion (Codex): the stop runs cancel first, for the run's own session, then ends the tree but not the shared broker (cancel exit ${exit})`,
      { timeout: 5000 },
      async () => {
        // prettier-ignore
        const c = new AbortController();
        const file = pidFile();
        /** @type {string[]} */ const order = [];
        /** @type {(string | undefined)[]} */ const sessions = [];
        /** @param {string} exe @param {readonly string[]} args @param {{ env?: NodeJS.ProcessEnv }} o */
        const spawnFake = (exe, args, o) => {
          sessions.push(o.env?.CODEX_COMPANION_SESSION_ID);
          if (args[1] !== "cancel") return spawn(exe, ["-e", COMPANION, MARKER, file], { stdio: ["ignore", "pipe", "pipe"] }); // prettier-ignore
          order.push(`cancel, tree ${alive(started.at(-4) ?? 0) ? "alive" : "gone"}`);
          return spawn(exe, ["-e", `process.exit(${exit})`, MARKER], { stdio: "ignore" });
        };
        const fake = /** @type {typeof spawn} */ (/** @type {unknown} */ (spawnFake));
        const p = runCompanion([], () => {}, "r1", { cwd: tmp, capMs: 60_000, verb: "review", signal: c.signal, spawn: fake }); // prettier-ignore
        const [root, k1, k2, broker] = await pidsOf(file);
        c.abort();
        const r = await p;
        assert.notEqual(r.code, 0);
        assert.deepEqual(order, ["cancel, tree alive"]);
        assert.ok(sessions[0]?.startsWith("xenomoon-r1-") && sessions[0] === sessions[1], "run and cancel share one session id"); // prettier-ignore
        noneLeft([root ?? 0, k1 ?? 0, k2 ?? 0]);
        assert.equal(alive(broker ?? 0), true, "the shared broker was killed");
      },
    );
  }
});

/** A node process that runs `code` (an ES module) with the clone module loaded. @param {string} code */
const clonePrelude = `import { makeClone, stopWithProcess } from ${JSON.stringify(pathToFileURL(path.resolve(import.meta.dirname, "../cli/security-review.clone.js")).href)};`; // prettier-ignore
/** The review's stand-in: it takes its stop, makes a clone under argv[1] and prints it. */
const REVIEW = `${clonePrelude} stopWithProcess({ pollMs: 50, endMs: 200 }); console.log(makeClone(process.argv[1])); setInterval(() => {}, 1e3);`; // prettier-ignore

/** Start the stand-in; answers it and its clone folder. @param {string} root
 * @returns {Promise<{ child: import("node:child_process").ChildProcess, dir: string }>} */
function startReview(root) {
  const child = spawn(process.execPath, ["--input-type=module", "-e", REVIEW, root, MARKER], { stdio: ["ignore", "pipe", "inherit"] }); // prettier-ignore
  if (child.pid) started.push(child.pid);
  return new Promise((resolve) => {
    child.stdout.once("data", (d) => {
      resolve({ child, dir: String(d).trim() });
    });
  });
}
/** The first line `child` prints, as JSON. @param {import("node:child_process").ChildProcess} child
 * @returns {Promise<unknown>} */
const firstJson = (child) =>
  new Promise((resolve) => {
    child.stdout?.once("data", (d) => {
      resolve(JSON.parse(String(d)));
    });
  });
/** Wait until `dir` is gone (at most 2 s). @param {string} dir */
async function goneSoon(dir) {
  for (let i = 0; i < 100 && existsSync(dir); i++) await nap(20);
  return !existsSync(dir);
}

describe("the review deletes its clone (#345)", () => {
  for (const sig of /** @type {const} */ (["SIGTERM", "SIGINT"])) {
    it(`on ${sig}`, async () => {
      const root = testTempDir("xm-kt-clone-");
      const { child, dir } = await startReview(root);
      assert.equal(existsSync(path.join(dir, OWNER_FILE)), true);
      child.kill(sig);
      assert.equal(await goneSoon(dir), true, "the clone is left");
    });
  }

  it("when its parent dies", async () => {
    const root = testTempDir("xm-kt-clone-");
    const mid = `const {spawn}=require('child_process');const c=spawn(process.execPath,['--input-type=module','-e',${JSON.stringify(REVIEW)},${JSON.stringify(root)},'${MARKER}'],{stdio:['ignore','pipe','inherit']});c.stdout.once('data',(d)=>{console.log(JSON.stringify({pid:c.pid,dir:String(d).trim()}));setTimeout(()=>process.exit(0),50);});`; // prettier-ignore
    const parent = spawn(process.execPath, ["-e", mid, MARKER], { stdio: ["ignore", "pipe", "inherit"] }); // prettier-ignore
    if (parent.pid) started.push(parent.pid);
    const { pid, dir } = /** @type {{ pid: number, dir: string }} */ (await firstJson(parent));
    started.push(pid);
    assert.equal(await goneSoon(dir), true, "the clone is left");
    for (let i = 0; i < 50 && alive(pid); i++) await nap(20);
    assert.equal(alive(pid), false);
  });

  it("a next review deletes a clone with no process, and leaves a live one and one with no owner file", async () => {
    const root = testTempDir("xm-kt-sweep-");
    const dead = spawn(process.execPath, ["-e", "setTimeout(()=>{},300)", MARKER], { stdio: "ignore" }); // prettier-ignore
    const pid = /** @type {number} */ (dead.pid);
    started.push(pid);
    const start = startOf(pid);
    await new Promise((r) => dead.once("close", r));
    const mk = (/** @type {string} */ name, /** @type {unknown} */ owner) => {
      const d = path.join(root, `${CLONE_PREFIX}${name}`);
      mkdirSync(d);
      if (owner) writeFileSync(path.join(d, OWNER_FILE), JSON.stringify(owner));
      return d;
    };
    const old = mk("old", { pid, start });
    const mine = mk("mine", { pid: process.pid, start: startOf(process.pid) });
    const reused = mk("reused", { pid: process.pid, start: "Mon Jan  1 00:00:00 2001" });
    const starting = mk("starting", null);
    assert.deepEqual(sweepClones(root).sort(), [old, reused].sort());
    assert.equal(existsSync(mine) && existsSync(starting), true);
  });
});
