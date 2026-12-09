// node:test coverage for broker-sweep.js. Every side effect is a fake: no real process is listed,
// looked up or signalled, and the grace period runs on a fake clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { brokerCwd, parseProcessTable, sweepProjectBrokers } from "./broker-sweep.js";

const PROJ = "/work/proj";
const BROKER = "/x/plugins/codex/scripts/app-server-broker.mjs";
/** @param {string} cwd */
const brokerArgs = (cwd) =>
  `/usr/bin/node ${BROKER} serve --endpoint unix:/t/s --cwd ${cwd} --pid-file /t/p`;

/** A fake world: a mutable process table, cwds, a clock, and a record of every signal.
 * `dieOn` names the signal each pid obeys (absent = ignores both, so only KILL in reality).
 * @param {{ pid: number, ppid: number, args: string }[]} procs
 * @param {Record<number, string>} [cwds]
 * @param {Record<number, string>} [dieOn] */
function world(procs, cwds = {}, dieOn = {}) {
  let table = [...procs];
  let clock = 0;
  /** @type {[number, string][]} */
  const signals = [];
  /** @type {number[]} */
  const sleeps = [];
  const deps = {
    listProcesses: async () => table.map((p) => ({ ...p })),
    /** @param {number[]} pids */
    cwdsOf: async (pids) =>
      pids.filter((pid) => cwds[pid]).map((pid) => ({ pid, cwd: cwds[pid] ?? "" })),
    /** @param {number} pid @param {string} sig */
    kill: (pid, sig) => {
      if (!table.some((p) => p.pid === pid)) throw new Error("ESRCH");
      signals.push([pid, sig]);
      if (dieOn[pid] === sig || sig === "SIGKILL") table = table.filter((p) => p.pid !== pid);
    },
    /** @param {number} ms */
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    realpath: (/** @type {string} */ p) => p,
  };
  return {
    deps,
    signals,
    sleeps,
    /** @param {(t: typeof table) => typeof table} f */
    mutate: (f) => {
      table = f(table);
    },
  };
}

test("parses the ps table and reads a broker's --cwd, spaces included", () => {
  assert.deepEqual(parseProcessTable("  12   1 /usr/bin/node a b\n\n 7 12 x\n"), [
    { pid: 12, ppid: 1, args: "/usr/bin/node a b" },
    { pid: 7, ppid: 12, args: "x" },
  ]);
  assert.equal(brokerCwd(brokerArgs("/a b/c")), "/a b/c");
  assert.equal(brokerCwd("/usr/bin/node /x/other.mjs serve --cwd /a"), null);
});

test("no live session: brokers inside the folder are stopped children first, others untouched", async () => {
  const w = world(
    [
      { pid: 100, ppid: 1, args: brokerArgs(PROJ) },
      { pid: 101, ppid: 100, args: "codex app-server" },
      { pid: 102, ppid: 101, args: "node_repl" },
      { pid: 200, ppid: 1, args: brokerArgs(`${PROJ}/.worktrees/a`) },
      { pid: 300, ppid: 1, args: brokerArgs("/work/proj-other") },
      { pid: 400, ppid: 1, args: "claude --dangerously-skip-permissions" },
    ],
    { 400: "/elsewhere" },
    { 100: "SIGTERM", 101: "SIGTERM", 102: "SIGTERM", 200: "SIGTERM" },
  );
  const r = await sweepProjectBrokers(PROJ, w.deps);
  assert.equal(r.outcome, "stopped");
  assert.deepEqual(r.brokers, [100, 200]);
  assert.deepEqual(r.terminated, [102, 101, 100, 200]);
  assert.deepEqual(r.killed, []);
  assert.ok(w.signals.every(([pid]) => pid !== 300 && pid !== 400));
});

test("a live hub or terminal Claude in the folder keeps everything and says why", async () => {
  for (const args of [
    "/i/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude --output-format stream-json",
    "claude --dangerously-skip-permissions",
  ]) {
    const w = world(
      [
        { pid: 100, ppid: 1, args: brokerArgs(PROJ) },
        { pid: 500, ppid: 1, args },
      ],
      { 500: `${PROJ}/sub` },
    );
    const r = await sweepProjectBrokers(PROJ, w.deps);
    assert.equal(r.outcome, "kept");
    assert.match(r.reason, /live Claude process works in this folder \(pid 500\)/);
    assert.deepEqual(r.live, [{ pid: 500, cwd: `${PROJ}/sub` }]);
    assert.deepEqual(w.signals, []);
  }
});

test("a non-claude process in the folder does not keep the brokers", async () => {
  const w = world(
    [
      { pid: 100, ppid: 1, args: brokerArgs(PROJ) },
      { pid: 600, ppid: 1, args: "/bin/zsh -l claude" },
    ],
    { 600: PROJ },
    { 100: "SIGTERM" },
  );
  const r = await sweepProjectBrokers(PROJ, w.deps);
  assert.equal(r.outcome, "stopped");
  assert.deepEqual(w.signals, [[100, "SIGTERM"]]);
});

test("unknown working folders keep everything", async () => {
  const w = world([
    { pid: 100, ppid: 1, args: brokerArgs(PROJ) },
    { pid: 500, ppid: 1, args: "claude" },
  ]);
  w.deps.cwdsOf = async () => {
    throw new Error("lsof missing");
  };
  const r = await sweepProjectBrokers(PROJ, w.deps);
  assert.equal(r.outcome, "kept");
  assert.match(r.reason, /working folders unknown/);
  assert.deepEqual(w.signals, []);
});

test("a broker ignoring SIGTERM gets SIGKILL after the injected grace, on the fake clock", async () => {
  const w = world([
    { pid: 100, ppid: 1, args: brokerArgs(PROJ) },
    { pid: 101, ppid: 100, args: "codex app-server" },
  ]);
  const r = await sweepProjectBrokers(PROJ, { ...w.deps, graceMs: 1000, pollMs: 300 });
  assert.equal(r.outcome, "stopped");
  assert.deepEqual(r.killed, [101, 100]);
  assert.deepEqual(w.signals, [
    [101, "SIGTERM"],
    [100, "SIGTERM"],
    [101, "SIGKILL"],
    [100, "SIGKILL"],
  ]);
  assert.deepEqual(w.sleeps, [300, 300, 300, 100]);
});

test("a pid reused by another process during the wait is not killed", async () => {
  const w = world([{ pid: 100, ppid: 1, args: brokerArgs(PROJ) }]);
  const sleep = w.deps.sleep;
  w.deps.sleep = async (ms) => {
    await sleep(ms);
    w.mutate(() => [{ pid: 100, ppid: 1, args: "/usr/bin/vim notes.txt" }]);
  };
  const r = await sweepProjectBrokers(PROJ, { ...w.deps, graceMs: 500 });
  assert.deepEqual(r.killed, []);
  assert.deepEqual(w.signals, [[100, "SIGTERM"]]);
});

test("no broker for the folder, or no process list: nothing is signalled", async () => {
  const w = world([{ pid: 300, ppid: 1, args: brokerArgs("/work/proj-other") }]);
  const r = await sweepProjectBrokers(PROJ, w.deps);
  assert.equal(r.outcome, "none");
  w.deps.listProcesses = async () => {
    throw new Error("ps missing");
  };
  const r2 = await sweepProjectBrokers(PROJ, w.deps);
  assert.equal(r2.outcome, "none");
  assert.match(r2.reason, /process list unavailable/);
  assert.deepEqual(w.signals, []);
});

test("a Claude process lsof gives no folder for keeps everything while it still runs", async () => {
  const w = world([
    { pid: 100, ppid: 1, args: brokerArgs(PROJ) },
    { pid: 500, ppid: 1, args: "claude --dangerously-skip-permissions" },
  ]);
  const r = await sweepProjectBrokers(PROJ, w.deps);
  assert.equal(r.outcome, "kept");
  assert.match(r.reason, /working folder unknown for Claude pid 500/);
  assert.deepEqual(w.signals, []);
});

test("a Claude process lsof gives no folder for, gone on re-read, does not keep the brokers", async () => {
  const w = world(
    [
      { pid: 100, ppid: 1, args: brokerArgs(PROJ) },
      { pid: 500, ppid: 1, args: "claude --dangerously-skip-permissions" },
    ],
    {},
    { 100: "SIGTERM" },
  );
  w.deps.cwdsOf = async () => {
    w.mutate((t) => t.filter((p) => p.pid !== 500)); // exited between ps and lsof
    return [];
  };
  const r = await sweepProjectBrokers(PROJ, w.deps);
  assert.equal(r.outcome, "stopped");
  assert.deepEqual(w.signals, [[100, "SIGTERM"]]);
});

test("a Claude executable whose path has a space is still seen as live", async () => {
  const w = world(
    [
      { pid: 100, ppid: 1, args: brokerArgs(PROJ) },
      {
        pid: 500,
        ppid: 1,
        args: "/Users/a/Application Support/sdk/claude --output-format stream-json",
      },
    ],
    { 500: PROJ },
  );
  const r = await sweepProjectBrokers(PROJ, w.deps);
  assert.equal(r.outcome, "kept");
  assert.match(r.reason, /pid 500/);
  assert.deepEqual(w.signals, []);
});
