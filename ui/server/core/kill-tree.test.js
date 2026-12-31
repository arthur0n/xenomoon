// kill-tree.js (#345) with real processes: a node child that starts two grandchildren; one shape
// whose grandchildren ignore SIGTERM. Every process a test starts is killed in its `after`, also
// when the test fails. The marker `xm-kt-marker` is in every command line, for `pgrep -f`.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { killOnStop, killTree, closeReason, graceOf, readProcs, sameProcess, startOf, stopSleep, STOP_GRACE_MS } from "./kill-tree.js"; // prettier-ignore

export const MARKER = "xm-kt-marker";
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
export function alive(pid) {
  try {
    process.kill(pid, 0);
    return readProcs().some((p) => p.pid === pid);
  } catch {
    return false;
  }
}

/** A child with two grandchildren; `ignoreTerm`: the grandchildren ignore SIGTERM.
 * @param {boolean} [ignoreTerm] @returns {Promise<{ child: import("node:child_process").ChildProcess, kids: number[] }>} */
export function spawnTree(ignoreTerm = false) {
  const kid = `${ignoreTerm ? "process.on('SIGTERM',()=>{});" : ""}setInterval(()=>{},1e3)`;
  const code = `const {spawn}=require('child_process');const k=[0,1].map(()=>spawn(process.execPath,['-e',${JSON.stringify(kid)},'${MARKER}'],{stdio:'ignore'}));setTimeout(()=>console.log(JSON.stringify(k.map(c=>c.pid))),100);setInterval(()=>{},1e3);`; // prettier-ignore
  const child = spawn(process.execPath, ["-e", code, MARKER], { stdio: ["ignore", "pipe", "ignore"] }); // prettier-ignore
  if (child.pid) started.push(child.pid);
  return new Promise((resolve, reject) => {
    child.stdout?.once("data", (d) => {
      /** @type {unknown} */ const raw = JSON.parse(String(d));
      const kids = /** @type {number[]} */ (raw);
      started.push(...kids);
      resolve({ child, kids });
    });
    child.once("error", reject);
  });
}

describe("killTree (#345)", () => {
  it("ends the child and every grandchild", async () => {
    const { child, kids } = await spawnTree();
    const r = await killTree(/** @type {number} */ (child.pid), { graceMs: 1000 });
    assert.deepEqual(r.left, []);
    for (const pid of [child.pid ?? 0, ...kids]) assert.equal(alive(pid), false, `pid ${pid} still runs`); // prettier-ignore
  });

  it("sends SIGKILL after the wait to the ones that ignore SIGTERM, also once their parent died", async () => {
    const { child, kids } = await spawnTree(true);
    const t0 = Date.now();
    const r = await killTree(/** @type {number} */ (child.pid), { graceMs: 200 });
    assert.ok(Date.now() - t0 >= 200, "the wait before SIGKILL");
    assert.deepEqual(r.left, []);
    for (const pid of kids) assert.equal(alive(pid), false, `pid ${pid} still runs`);
  });

  it("never kills a pid that another program got (pid + start time)", async () => {
    const { child, kids } = await spawnTree();
    const pid = /** @type {number} */ (child.pid);
    const r = await killTree(pid, { graceMs: 100, start: "Mon Jan  1 00:00:00 2001" });
    assert.deepEqual(r.left, []);
    assert.equal(alive(pid), true);
    for (const k of kids) assert.equal(alive(k), true);
    await killTree(pid, { graceMs: 100, start: startOf(pid) });
    assert.equal(alive(pid), false);
  });

  it("a remembered pid whose start time changed is not hit", async () => {
    /** @type {[number, string][]} */ const sent = [];
    // Read 1 (the root) and 2 (the tree) see pid 11 as our child; then 11 ended and a new program
    // got its number (another start time).
    let call = 0;
    const ps = () => (call++ < 2 ? [{ pid: 10, ppid: 1, start: "a" }, { pid: 11, ppid: 10, start: "b" }] : [{ pid: 10, ppid: 1, start: "a" }, { pid: 11, ppid: 1, start: "OTHER" }]); // prettier-ignore
    let killed = false;
    const kill = (/** @type {number} */ pid, /** @type {string} */ sig) => {
      sent.push([pid, sig]);
      if (sig === "SIGKILL") killed = true;
    };
    await killTree(10, { graceMs: 50, ps: () => (killed ? [] : ps()), kill, sleep: async () => {} }); // prettier-ignore
    assert.ok(!sent.some(([p, s]) => p === 11 && s === "SIGKILL"), JSON.stringify(sent));
  });

  it("looks again until none is left: a child born during the stop is ended too", async () => {
    /** @type {Set<number>} */ const dead = new Set();
    let rounds = 0;
    const ps = () => [{ pid: 20, ppid: 1, start: "a" }, ...(rounds > 0 ? [{ pid: 21, ppid: 20, start: "c" }] : [])].filter((p) => !dead.has(p.pid)); // prettier-ignore
    const kill = (/** @type {number} */ pid, /** @type {string} */ sig) => {
      if (sig !== "SIGKILL") return;
      // The first SIGKILL round: the root forks once more as it dies; the child survives until
      // the next round.
      if (pid === 20 && rounds++ === 0) return;
      dead.add(pid);
    };
    const r = await killTree(20, { graceMs: 0, ps, kill, sleep: async () => {} });
    assert.deepEqual(r.left, []);
    assert.ok(dead.has(21) && dead.has(20));
  });

  it("a root in its own process group: a grandchild whose parent exited before the first read is ended too (B1)", async () => {
    const leaf = `setInterval(()=>{},1e3)`;
    const mid = `const g=require('child_process').spawn(process.execPath,['-e',${JSON.stringify(leaf)},'${MARKER}'],{stdio:'ignore'});process.stdout.write(String(g.pid),()=>process.exit(0));`; // prettier-ignore
    const root = `const m=require('child_process').spawn(process.execPath,['-e',${JSON.stringify(mid)},'${MARKER}'],{stdio:['ignore','pipe','ignore']});let g='';m.stdout.on('data',d=>g+=d);m.on('exit',()=>setTimeout(()=>console.log(g.trim()),50));setInterval(()=>{},1e3);`; // prettier-ignore
    const child = spawn(process.execPath, ["-e", root, MARKER], { detached: true, stdio: ["ignore", "pipe", "ignore"] }); // prettier-ignore
    if (child.pid) started.push(child.pid);
    /** @type {number} */
    const orphan = await new Promise((resolve) => {
      child.stdout?.once("data", (d) => {
        resolve(Number(String(d).trim()));
      });
    });
    started.push(orphan);
    assert.equal(
      readProcs().find((p) => p.pid === orphan)?.ppid,
      1,
      "the grandchild hangs under pid 1",
    );
    const r = await killTree(/** @type {number} */ (child.pid), { graceMs: 500 });
    assert.deepEqual(r.left, []);
    assert.equal(alive(orphan), false, "the orphan still runs");
  });

  it("a stop's reason may ask for the short wait of a closing server", () => {
    const c = new AbortController();
    assert.equal(graceOf(c.signal), STOP_GRACE_MS);
    c.abort(closeReason("server closes"));
    assert.equal(graceOf(c.signal), 1000);
  });

  it("killOnStop ends the tree when the signal stops, and sameProcess sees it gone", async () => {
    const { child, kids } = await spawnTree();
    const pid = /** @type {number} */ (child.pid);
    const start = startOf(pid);
    const c = new AbortController();
    const hook = killOnStop(child, c.signal);
    assert.equal(sameProcess(pid, start), true);
    c.abort(closeReason("stop", 200));
    await hook.gone();
    assert.equal(hook.stopped(), true);
    assert.equal(sameProcess(pid, start), false);
    for (const k of kids) assert.equal(alive(k), false);
  });

  it("stopSleep ends at the stop", async () => {
    const c = new AbortController();
    const t0 = Date.now();
    setTimeout(() => {
      c.abort();
    }, 20);
    await stopSleep(10_000, c.signal);
    assert.ok(Date.now() - t0 < 1000);
  });
});
