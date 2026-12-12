// node:test coverage for the sweep's `alsoGone` (#170): brokers whose --cwd folder was removed.
// Every side effect is a fake: ps, lsof, kill, the clock and realpath (/tmp is a link to /private/tmp).
import { test } from "node:test";
import assert from "node:assert/strict";
import { sweepProjectBrokers } from "./broker-sweep.js";

const PROJ = "/work/proj";
const GONE = "/tmp/wt-170"; // removed; lsof reports it by its real path
const BROKER = "/x/plugins/codex/scripts/app-server-broker.mjs";
/** @param {string} cwd */
const brokerArgs = (cwd) =>
  `/usr/bin/node ${BROKER} serve --endpoint unix:/t/s --cwd ${cwd} --pid-file /t/p`;

/** @param {string} code */
const fail = (code) => Object.assign(new Error(code), { code });

/** @param {string} p @param {Record<string, string>} [codes] path prefix -> error code */
function realpath(p, codes = {}) {
  for (const [prefix, code] of Object.entries(codes)) if (p.startsWith(prefix)) throw fail(code);
  if (/^(\/private)?\/tmp\/wt-170(\/|$)/.test(p)) throw fail("ENOENT");
  return p.replace(/^\/tmp(?=\/|$)/, "/private/tmp");
}

/** @param {{ pid: number, args: string }[]} procs @param {Record<number, string>} cwds
 * @param {object} [extra] @param {Record<string, string>} [codes] */
function world(procs, cwds, extra = {}, codes = {}) {
  let table = procs.map((p) => ({ ppid: 1, start: "T", ...p }));
  /** @type {[number, string][]} */
  const signals = [];
  let clock = 0;
  const deps = {
    listProcesses: async () => table.map((p) => ({ ...p })),
    /** @param {number[]} pids */
    cwdsOf: async (pids) =>
      pids.filter((pid) => cwds[pid]).map((pid) => ({ pid, cwd: cwds[pid] ?? "" })),
    /** @param {number} pid @param {string} sig */
    kill: (pid, sig) => {
      signals.push([pid, sig]);
      table = table.filter((p) => p.pid !== pid);
    },
    /** @param {number} ms */
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
    realpath: (/** @type {string} */ p) => realpath(p, codes),
    ...extra,
  };
  return { deps, signals };
}

test("alsoGone: a broker whose removed --cwd is its own working folder, no live Claude, is stopped", async () => {
  const w = world(
    [{ pid: 100, args: brokerArgs(GONE) }],
    { 100: `/private${GONE}` },
    { alsoGone: true },
  );
  const r = await sweepProjectBrokers(PROJ, w.deps);
  assert.equal(r.outcome, "stopped");
  assert.deepEqual(r.brokers, [100]);
  assert.deepEqual(w.signals, [[100, "SIGTERM"]]);
});

test("alsoGone: a live Claude in the removed folder keeps its broker, checked per folder", async () => {
  const w = world(
    [
      { pid: 100, args: brokerArgs(GONE) },
      { pid: 500, args: "claude --dangerously-skip-permissions" },
    ],
    { 100: `/private${GONE}`, 500: `/private${GONE}/sub` },
    { alsoGone: true },
  );
  const r = await sweepProjectBrokers(PROJ, w.deps);
  assert.equal(r.outcome, "kept");
  assert.match(r.reason, /live Claude process works in this folder \(pid 500\)/);
  assert.deepEqual(w.signals, []);

  const mixed = world(
    [
      { pid: 100, args: brokerArgs(GONE) },
      { pid: 200, args: brokerArgs(PROJ) },
      { pid: 500, args: "claude" },
    ],
    { 100: `/private${GONE}`, 500: PROJ },
    { alsoGone: true },
  );
  const r2 = await sweepProjectBrokers(PROJ, mixed.deps);
  assert.deepEqual(r2.brokers, [100]);
  assert.deepEqual(
    mixed.signals,
    [[100, "SIGTERM"]],
    "the project's broker stays: a Claude works there",
  );
});

test("alsoGone: a working folder that differs from the removed --cwd keeps the broker", async () => {
  const w = world(
    [{ pid: 100, args: brokerArgs(GONE) }],
    { 100: "/private/tmp/other" },
    { alsoGone: true },
  );
  const r = await sweepProjectBrokers(PROJ, w.deps);
  assert.equal(r.outcome, "kept");
  assert.deepEqual(r.unconfirmed, [100]);
  assert.deepEqual(w.signals, []);
});

test("alsoGone: a path that cannot be read keeps the broker", async () => {
  const cwd = world(
    [{ pid: 100, args: brokerArgs(GONE) }],
    { 100: `/private${GONE}` }, // the same folder by name, but realpath cannot read it
    { alsoGone: true },
    { [`/private${GONE}`]: "EACCES" },
  );
  const r = await sweepProjectBrokers(PROJ, cwd.deps);
  assert.equal(r.outcome, "kept");
  assert.deepEqual(r.unconfirmed, [100]);
  assert.deepEqual(cwd.signals, []);

  const flag = world(
    [{ pid: 100, args: brokerArgs("/locked/wt") }],
    { 100: "/locked/wt" },
    { alsoGone: true },
    { "/locked": "EACCES" },
  );
  const r2 = await sweepProjectBrokers(PROJ, flag.deps);
  assert.notEqual(r2.outcome, "stopped");
  assert.deepEqual(flag.signals, []);
});

test("without alsoGone a broker of a removed folder outside the project is not considered", async () => {
  const w = world([{ pid: 100, args: brokerArgs(GONE) }], { 100: `/private${GONE}` });
  const r = await sweepProjectBrokers(PROJ, w.deps);
  assert.equal(r.outcome, "none");
  assert.deepEqual(w.signals, []);
});

test("a removed project folder (cleanup) is matched through its parent's real path", async () => {
  const w = world([{ pid: 100, args: brokerArgs(GONE) }], { 100: `/private${GONE}` });
  const r = await sweepProjectBrokers(GONE, w.deps);
  assert.equal(r.outcome, "stopped");
  assert.deepEqual(w.signals, [[100, "SIGTERM"]]);
});
