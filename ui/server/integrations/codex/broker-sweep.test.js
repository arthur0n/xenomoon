// node:test coverage for broker-sweep.js. Every side effect is a fake: no real process is listed,
// looked up or signalled, and the grace period and the deadline run on a fake clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { brokerCwd, parseProcessTable, sweepProjectBrokers } from "./broker-sweep.js";

const PROJ = "/work/proj";
const BROKER = "/x/plugins/codex/scripts/app-server-broker.mjs";
/** @param {string} cwd @param {string} [endpoint] */
const brokerArgs = (cwd, endpoint = "unix:/t/s") =>
  `/usr/bin/node ${BROKER} serve --endpoint ${endpoint} --cwd ${cwd} --pid-file /t/p`;

/** A fake world: a mutable process table, cwds, a clock, and a record of every signal.
 * A broker's working folder defaults to its `--cwd`, as the vendored spawn sets it.
 * `dieOn` names the signal each pid obeys (absent = ignores both, so only KILL in reality).
 * `psCostMs` / `lsofCostMs` advance the fake clock per call, for a slow discovery.
 * @param {{ pid: number, ppid: number, args: string, start?: string }[]} procs
 * @param {Record<number, string>} [cwdsIn]
 * @param {Record<number, string>} [dieOn]
 * @param {{ psCostMs?: number, lsofCostMs?: number }} [cost] */
function world(procs, cwdsIn = {}, dieOn = {}, cost = {}) {
  let table = [...procs];
  let clock = 0;
  /** @type {Record<number, string>} */
  const cwds = {};
  for (const p of procs) {
    const c = brokerCwd(p.args);
    if (c !== null) cwds[p.pid] = c;
  }
  Object.assign(cwds, cwdsIn);
  /** @type {[number, string][]} */
  const signals = [];
  /** @type {number[]} */
  const signalTimes = [];
  /** @type {number[]} */
  const sleeps = [];
  /** @type {{ at: number, timeoutMs: number }[]} */
  const timeouts = [];
  const deps = {
    /** @param {number} timeoutMs */
    listProcesses: async (timeoutMs) => {
      timeouts.push({ at: clock, timeoutMs });
      clock += Math.min(cost.psCostMs ?? 0, timeoutMs);
      if ((cost.psCostMs ?? 0) > timeoutMs) throw new Error("ps timed out");
      return table.map((p) => ({ ...p }));
    },
    /** @param {number[]} pids @param {number} timeoutMs */
    cwdsOf: async (pids, timeoutMs) => {
      timeouts.push({ at: clock, timeoutMs });
      clock += Math.min(cost.lsofCostMs ?? 0, timeoutMs);
      if ((cost.lsofCostMs ?? 0) > timeoutMs) throw new Error("lsof timed out");
      return pids.filter((pid) => cwds[pid]).map((pid) => ({ pid, cwd: cwds[pid] ?? "" }));
    },
    /** @param {number} pid @param {string} sig */
    kill: (pid, sig) => {
      if (!table.some((p) => p.pid === pid)) throw new Error("ESRCH");
      signals.push([pid, sig]);
      signalTimes.push(clock);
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
    signalTimes,
    sleeps,
    timeouts,
    /** @param {(t: typeof table) => typeof table} f */
    mutate: (f) => {
      table = f(table);
    },
  };
}

test("parses the ps table with start times and reads a broker's --cwd, spaces included", () => {
  const out = "  12   1 Wed Dec  9 00:09:22 2026     /usr/bin/node a b\n\n 7 12 x\n";
  assert.deepEqual(parseProcessTable(out), [
    { pid: 12, ppid: 1, start: "Wed Dec  9 00:09:22 2026", args: "/usr/bin/node a b" },
    { pid: 7, ppid: 12, start: "", args: "x" },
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
    return [{ pid: 100, cwd: PROJ }];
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

test("a broker pid reused between discovery and SIGTERM is never signalled", async () => {
  for (const reused of [
    { pid: 100, ppid: 1, start: "T2", args: "/usr/bin/vim notes.txt" },
    { pid: 100, ppid: 1, start: "T2", args: brokerArgs(PROJ) },
  ]) {
    const w = world([{ pid: 100, ppid: 1, start: "T1", args: brokerArgs(PROJ) }]);
    const cwdsOf = w.deps.cwdsOf;
    w.deps.cwdsOf = async (pids, ms) => {
      const r = await cwdsOf(pids, ms);
      w.mutate(() => [reused]); // the broker exited and its pid now names another process
      return r;
    };
    const r = await sweepProjectBrokers(PROJ, w.deps);
    assert.deepEqual(w.signals, []);
    assert.equal(r.outcome, "kept");
    assert.match(r.reason, /pids were reused before signalling/);
  }
});

test("a pid reused with the same command line but a new start time is not killed", async () => {
  const w = world([{ pid: 100, ppid: 1, start: "T1", args: brokerArgs(PROJ) }]);
  const sleep = w.deps.sleep;
  w.deps.sleep = async (ms) => {
    await sleep(ms);
    w.mutate(() => [{ pid: 100, ppid: 1, start: "T2", args: brokerArgs(PROJ) }]);
  };
  const r = await sweepProjectBrokers(PROJ, { ...w.deps, graceMs: 500 });
  assert.deepEqual(r.killed, []);
  assert.deepEqual(w.signals, [[100, "SIGTERM"]]);
});

test("a broker whose working folder disagrees with its --cwd, or is unknown, is kept", async () => {
  const other = `${PROJ} --x/other`; // another project; its --cwd reads as PROJ
  const w = world(
    [
      { pid: 100, ppid: 1, args: brokerArgs(other) },
      { pid: 200, ppid: 1, args: brokerArgs(PROJ) },
    ],
    { 100: other },
  );
  const r = await sweepProjectBrokers(PROJ, { ...w.deps, graceMs: 0 });
  assert.deepEqual(r.unconfirmed, [100]);
  assert.ok(w.signals.every(([pid]) => pid !== 100));
  assert.deepEqual(r.brokers, [200]);

  const lone = world([{ pid: 100, ppid: 1, args: brokerArgs(other) }], { 100: other });
  const r2 = await sweepProjectBrokers(PROJ, lone.deps);
  assert.equal(r2.outcome, "kept");
  assert.match(r2.reason, /kept broker pid 100: working folder outside the folder or unknown/);
  assert.deepEqual(lone.signals, []);

  const unknown = world([{ pid: 100, ppid: 1, args: brokerArgs(PROJ) }]);
  unknown.deps.cwdsOf = async () => [];
  const r3 = await sweepProjectBrokers(PROJ, unknown.deps);
  assert.equal(r3.outcome, "kept");
  assert.deepEqual(unknown.signals, []);
});

test("a slow discovery still gets SIGKILL out inside the stop deadline", async () => {
  const w = world(
    [
      { pid: 100, ppid: 1, args: brokerArgs(PROJ) },
      { pid: 101, ppid: 100, args: "codex app-server" },
    ],
    {},
    {},
    { psCostMs: 150, lsofCostMs: 400 },
  );
  const r = await sweepProjectBrokers(PROJ, {
    ...w.deps,
    graceMs: 1000,
    pollMs: 250,
    deadlineMs: 1400,
  });
  assert.deepEqual(r.killed, [101, 100]);
  const kills = w.signals.flatMap(([, sig], i) =>
    sig === "SIGKILL" ? [w.signalTimes[i] ?? 0] : [],
  );
  assert.equal(kills.length, 2);
  assert.ok(
    kills.every((t) => t <= 1400),
    `SIGKILL at ${kills.join(", ")} ms`,
  );
  assert.ok(
    w.timeouts.every((c) => c.at + c.timeoutMs <= 1400),
    JSON.stringify(w.timeouts),
  );
});

test("a discovery that uses up the stop deadline signals nothing", async () => {
  const w = world([{ pid: 100, ppid: 1, args: brokerArgs(PROJ) }], {}, {}, { lsofCostMs: 1300 });
  const r = await sweepProjectBrokers(PROJ, { ...w.deps, deadlineMs: 1400 });
  assert.equal(r.outcome, "kept");
  assert.match(r.reason, /stop deadline reached before signalling/);
  assert.deepEqual(w.signals, []);
});

test("a broker whose --cwd and working folder are two different folders inside the project is kept", async () => {
  const w = world([{ pid: 100, ppid: 1, args: brokerArgs(`${PROJ}/a`) }], { 100: `${PROJ}/b` });
  const r = await sweepProjectBrokers(PROJ, w.deps);
  assert.equal(r.outcome, "kept");
  assert.deepEqual(r.unconfirmed, [100]);
  assert.deepEqual(w.signals, []);

  const slash = world(
    [{ pid: 100, ppid: 1, args: brokerArgs(`${PROJ}/`) }],
    { 100: PROJ },
    {
      100: "SIGTERM",
    },
  );
  const r2 = await sweepProjectBrokers(PROJ, slash.deps);
  assert.deepEqual(r2.brokers, [100]);
  assert.deepEqual(slash.signals, [[100, "SIGTERM"]]);
});

test("a sleep that runs past the deadline ends the sweep: no read and no signal after it", async () => {
  const w = world([{ pid: 100, ppid: 1, args: brokerArgs(PROJ) }]);
  const costs = [0, 1000, 0, 1];
  let call = 0;
  const list = w.deps.listProcesses;
  w.deps.listProcesses = async (ms) => {
    const procs = await list(ms);
    const cost = Math.min(costs[call++] ?? 0, ms);
    await w.deps.sleep(cost); // advances the fake clock
    w.sleeps.pop();
    return procs;
  };
  const sleep = w.deps.sleep;
  const deps = {
    ...w.deps,
    /** @param {number} ms */
    sleep: async (ms) => sleep(ms === 200 ? 600 : ms),
    deadlineMs: 1400,
  };
  const r = await sweepProjectBrokers(PROJ, deps);
  assert.deepEqual(w.signals, [[100, "SIGTERM"]]);
  assert.ok(
    w.signalTimes.every((t) => t <= 1400),
    `signals at ${w.signalTimes.join(", ")} ms`,
  );
  assert.ok(
    w.timeouts.every((c) => c.at < 1400 && c.timeoutMs > 0),
    JSON.stringify(w.timeouts),
  );
  assert.match(r.reason, /stop deadline reached before SIGKILL/);
});

test("same pid and start time but another --endpoint is another process, never signalled", async () => {
  const w = world([
    { pid: 100, ppid: 1, start: "T1", args: brokerArgs(PROJ, "unix:/tmp/cxc-aaaa/broker.sock") },
  ]);
  const cwdsOf = w.deps.cwdsOf;
  w.deps.cwdsOf = async (pids, ms) => {
    const r = await cwdsOf(pids, ms);
    w.mutate(() => [
      { pid: 100, ppid: 1, start: "T1", args: brokerArgs(PROJ, "unix:/tmp/cxc-bbbb/broker.sock") },
    ]);
    return r;
  };
  const r = await sweepProjectBrokers(PROJ, w.deps);
  assert.deepEqual(w.signals, []);
  assert.match(r.reason, /pids were reused before signalling/);
});
