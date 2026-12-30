// full-gate (#337): the gate's words reach the gate unchanged, queued and direct; its code is passed
// through; it says when it waits and when the gate starts; a stop while waiting is "did not run" (75);
// inside a gate, on CI and without sem it runs directly. Every test uses a FAKE sem and a temp home.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { NOT_RUN, SEM_ARGS, innerCommand, queueHome, runFullGate } from "./full-gate.js";
import { MARKER, OWNER_VAR, STARTED_SIGNAL, WORDS_VAR, runInner, watchedChain } from "./full-gate.inner.js"; // prettier-ignore

const CLI = fileURLToPath(new URL("./full-gate.js", import.meta.url));

/** A spawn stand-in: records its calls; `act` runs on the next tick with the child.
 * @param {(child: EventEmitter & { killed: string[] }) => void} [act] */
function fakeSpawn(act = () => {}) {
  /** @type {{ cmd: string, args: string[], opts: { env?: NodeJS.ProcessEnv, detached?: boolean } }[]} */
  const calls = [];
  /** @type {(EventEmitter & { killed: string[], pid: number })[]} */
  const children = [];
  /** @param {string} cmd @param {string[]} args @param {{ env?: NodeJS.ProcessEnv }} opts */
  const fn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    /** @type {string[]} */
    const killed = [];
    const child = Object.assign(new EventEmitter(), {
      killed,
      pid: 4242,
      kill: (/** @type {string} */ sig) => killed.push(sig),
    });
    children.push(child);
    setImmediate(() => {
      act(child);
    });
    return child;
  };
  const spawn = /** @type {import("./full-gate.inner.js").SpawnFn} */ (/** @type {unknown} */ (fn)); // prettier-ignore
  return { spawn, calls, children };
}

/** Collects the log lines. */
function lines() {
  /** @type {string[]} */
  const out = [];
  return { out, log: (/** @type {string} */ m) => out.push(m) };
}

const WORDS = ["npm", "run", "a b", '"q"', "*"];

test("CI, a gate inside a gate and no sem run the words directly, with the marker, and say why", async () => {
  for (const [env, sem, why] of /** @type {[NodeJS.ProcessEnv, string | null, RegExp][]} */ ([
    [{ CI: "true" }, "/x/sem", /CI is set/],
    [{ [MARKER]: "1" }, "/x/sem", /inside a full gate/],
    [{}, null, /sem is not installed/],
  ])) {
    const fake = fakeSpawn((c) => c.emit("close", 3, null));
    const l = lines();
    const code = await runFullGate(WORDS, { env, sem, spawn: fake.spawn, log: l.log, signals: new EventEmitter() }); // prettier-ignore
    assert.equal(code, 3);
    assert.equal(l.out.length, 1);
    assert.match(l.out[0] ?? "", why);
    assert.match(l.out[0] ?? "", /runs directly without the queue/);
    const [call] = fake.calls;
    assert.deepEqual([call?.cmd, ...(call?.args ?? [])], WORDS);
    assert.equal(call?.opts.env?.[MARKER], "1");
  }
});

test("queued: sem gets the one queue's call, the words go through the environment", async () => {
  const home = testTempDir("xm-full-gate-home-");
  const fake = fakeSpawn((c) => c.emit("close", 0, null));
  const l = lines();
  const code = await runFullGate(WORDS, {
    ...{ env: { PATH: "/bin" }, sem: "/x/sem", spawn: fake.spawn, log: l.log, home },
    ...{ signals: new EventEmitter(), node: "/n/node", script: "/s/full gate.js", pid: 77 },
  });
  assert.equal(code, 0);
  const [call] = fake.calls;
  assert.equal(call?.cmd, "/x/sem");
  assert.deepEqual(call?.args, [...SEM_ARGS, "exec '/n/node' '/s/full gate.js' --inner"]);
  assert.deepEqual(SEM_ARGS, ["--plain", "--fg", "--id", "xenomoon-gate", "--jobs", "2", "--ungroup"]); // prettier-ignore
  const env = call?.opts.env ?? {};
  assert.equal(env.PARALLEL_HOME, queueHome(home));
  assert.equal(env.PARALLEL_HOME, join(home, ".xenomoon", "gate-queue"));
  assert.deepEqual(JSON.parse(env[WORDS_VAR] ?? ""), WORDS);
  assert.equal(env[OWNER_VAR], "77");
  assert.match(l.out[0] ?? "", /^full-gate: waiting for a place in the gate queue \(2 at a time\)/);
});

test("the gate's code is passed through queued, a fail too", async () => {
  for (const want of [0, 1, 3]) {
    const fake = fakeSpawn((c) => c.emit("close", want, null));
    const home = testTempDir("xm-full-gate-code-");
    const code = await runFullGate(["x"], { env: {}, sem: "/x/sem", spawn: fake.spawn, log: () => {}, home, signals: new EventEmitter() }); // prettier-ignore
    assert.equal(code, want);
  }
});

test("a line every 5 minutes with the time waited, none once the gate started", async () => {
  /** @type {(() => void)[]} */
  const ticks = [];
  let t = 1_000_000;
  const signals = new EventEmitter();
  const l = lines();
  const fake = fakeSpawn();
  const done = runFullGate(["x"], {
    ...{ env: {}, sem: "/x/sem", spawn: fake.spawn, log: l.log, signals },
    ...{ home: testTempDir("xm-full-gate-tick-"), now: () => t },
    every: (ms, fn) => {
      assert.equal(ms, 300000);
      ticks.push(fn);
      return () => {};
    },
  });
  t += 5 * 60_000;
  ticks[0]?.();
  t += 5 * 60_000;
  ticks[0]?.();
  signals.emit(STARTED_SIGNAL);
  t += 5 * 60_000;
  ticks[0]?.();
  fake.children[0]?.emit("close", 0, null);
  assert.equal(await done, 0);
  assert.deepEqual(l.out.slice(1), [
    "full-gate: still waiting for a place, 5 min so far",
    "full-gate: still waiting for a place, 10 min so far",
  ]);
});

test("stopped while waiting: sem gets SIGINT, the gate did not run, code 75", async () => {
  for (const sig of ["SIGTERM", "SIGINT"]) {
    const signals = new EventEmitter();
    const l = lines();
    const fake = fakeSpawn();
    const done = runFullGate(["x"], { env: {}, sem: "/x/sem", spawn: fake.spawn, log: l.log, signals, home: testTempDir("xm-full-gate-stop-") }); // prettier-ignore
    signals.emit(sig);
    const sem = fake.children[0];
    assert.deepEqual(sem?.killed, ["SIGINT"]);
    sem?.emit("close", 255, null);
    assert.equal(await done, NOT_RUN);
    assert.equal(l.out.at(-1), "full-gate: stopped while waiting, the gate did not run");
  }
});

test("the inner step runs the words with the marker, tells full-gate, and stops the group when one dies", async () => {
  /** @type {(() => void)[]} */
  const ticks = [];
  /** @type {[number, string][]} */
  const told = [];
  /** @type {number[]} */
  const groups = [];
  const dead = new Set();
  const l = lines();
  const fake = fakeSpawn();
  const env = { [WORDS_VAR]: JSON.stringify(WORDS), [OWNER_VAR]: "50", PATH: "/bin" };
  const done = runInner({
    ...{ env, spawn: fake.spawn, log: l.log, signals: new EventEmitter(), ppid: 60 },
    ...{ parent: (pid) => (pid === 60 ? 50 : null), alive: (pid) => !dead.has(pid) },
    ...{ notify: (pid, sig) => told.push([pid, sig]), killGroup: (pid) => groups.push(pid) },
    every: (_ms, fn) => (ticks.push(fn), () => {}),
  });
  const [call] = fake.calls;
  assert.deepEqual([call?.cmd, ...(call?.args ?? [])], WORDS);
  assert.equal(call?.opts.env?.[MARKER], "1");
  assert.equal(call?.opts.env?.[WORDS_VAR], undefined);
  assert.equal(call?.opts.detached, true);
  assert.deepEqual(told, [[50, STARTED_SIGNAL]]);
  assert.match(l.out[0] ?? "", /^full-gate: the gate starts: npm run a b "q" \*$/);
  ticks[0]?.();
  assert.deepEqual(groups, []);
  dead.add(60);
  ticks[0]?.();
  assert.deepEqual(groups, [4242]);
  fake.children[0]?.emit("close", null, "SIGTERM");
  assert.equal(await done, 143);
});

test("sem killed by a signal before the gate started: did not run, 75; after the start its code", async () => {
  for (const [start, want] of /** @type {[boolean, number][]} */ ([
    [false, NOT_RUN],
    [true, 137],
  ])) {
    const signals = new EventEmitter();
    const l = lines();
    const fake = fakeSpawn();
    const done = runFullGate(["x"], { env: {}, sem: "/x/sem", spawn: fake.spawn, log: l.log, signals, home: testTempDir("xm-full-gate-kill-") }); // prettier-ignore
    if (start) signals.emit(STARTED_SIGNAL);
    fake.children[0]?.emit("close", null, "SIGKILL");
    assert.equal(await done, want);
    assert.equal(l.out.at(-1) === "full-gate: stopped while waiting, the gate did not run", !start); // prettier-ignore
  }
});

test("when the gate's main process ends, what is left of its group is stopped, its code kept", async () => {
  /** @type {number[]} */
  const groups = [];
  const fake = fakeSpawn((c) => c.emit("close", 3, null));
  const env = { [WORDS_VAR]: JSON.stringify(["x"]), [OWNER_VAR]: "50" };
  const code = await runInner({
    ...{ env, spawn: fake.spawn, log: () => {}, signals: new EventEmitter(), ppid: 50 },
    ...{ parent: () => null, alive: () => true, notify: () => {}, every: () => () => {} },
    killGroup: (pid) => groups.push(pid),
  });
  assert.equal(code, 3);
  assert.deepEqual(groups, [4242]);
});

test("real run: when the gate's main process exits, the default stop ends its background child", async () => {
  const pidFile = join(testTempDir("xm-full-gate-group-"), "pid");
  const words = ["/bin/sh", "-c", 'sleep 30 & echo $! > "$0"; exit 4', pidFile];
  const env = { [WORDS_VAR]: JSON.stringify(words), [OWNER_VAR]: String(process.pid), PATH: "/usr/bin:/bin" }; // prettier-ignore
  const code = await runInner({
    ...{ env, log: () => {}, signals: new EventEmitter(), ppid: process.pid },
    ...{ parent: () => null, notify: () => {} },
  });
  assert.equal(code, 4);
  const pid = Number(readFileSync(pidFile, "utf8").trim());
  assert.ok(pid > 1);
  /** @param {number} p */
  const alive = (p) => {
    try {
      process.kill(p, 0);
      return true;
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 40 && alive(pid); i++) await sleep(50);
  const left = alive(pid);
  if (left) process.kill(pid, "SIGKILL");
  assert.equal(left, false, "the background child is gone");
});

test("the watched chain runs from the parent up to full-gate, else parent and owner", () => {
  const up = /** @type {Record<number, number>} */ ({ 9: 8, 8: 7 });
  assert.deepEqual(
    watchedChain(9, 7, (p) => up[p] ?? null),
    [9, 8, 7],
  );
  assert.deepEqual(
    watchedChain(9, 5, (p) => up[p] ?? null),
    [9, 5],
  );
});

// ── real processes with a fake sem ──────────────────────────────────────────

/** A temp folder with a fake `sem` (a sh script) and a temp home. @param {string} body */
function fakeSemDir(body) {
  const dir = testTempDir("xm-full-gate-sem-");
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "sem"), `#!/bin/sh\n${body}\n`);
  chmodSync(join(dir, "bin", "sem"), 0o755);
  mkdirSync(join(dir, "home"));
  return { PATH: `${join(dir, "bin")}:/usr/bin:/bin`, HOME: join(dir, "home") };
}
/** Runs its last argument with /bin/sh, as sem runs its command. */
const RUNS_LAST = 'for a; do last=$a; done\nexec /bin/sh -c "$last"';
const ECHO = "process.stdout.write(JSON.stringify(process.argv.slice(1)))";

test("real runs: quotes, a space and a * reach the gate the same queued and direct", () => {
  const env = fakeSemDir(RUNS_LAST);
  const words = [process.execPath, "-e", ECHO, "a b", '"q"', "*", "it's"];
  const queued = spawnSync(process.execPath, [CLI, ...words], { env, encoding: "utf8" });
  const direct = spawnSync(process.execPath, [CLI, ...words], { env: { ...env, CI: "true" }, encoding: "utf8" }); // prettier-ignore
  assert.equal(queued.status, 0, queued.stderr);
  assert.deepEqual(JSON.parse(queued.stdout), ["a b", '"q"', "*", "it's"]);
  assert.equal(direct.stdout, queued.stdout);
  assert.match(queued.stderr, /waiting for a place[^\n]*\nfull-gate: the gate starts: /);
  assert.match(direct.stderr, /CI is set, the gate runs directly/);
});

test("real runs: the exit code is passed through queued, pass and fail", () => {
  const env = fakeSemDir(RUNS_LAST);
  for (const want of [0, 3]) {
    const r = spawnSync(process.execPath, [CLI, process.execPath, "-e", `process.exit(${want})`], { env, encoding: "utf8" }); // prettier-ignore
    assert.equal(r.status, want, r.stderr);
  }
});

test("real runs: without sem on the PATH the gate runs directly and says so", () => {
  const env = { ...fakeSemDir(""), PATH: "/usr/bin:/bin" };
  const r = spawnSync(process.execPath, [CLI, process.execPath, "-e", "process.exit(4)"], { env, encoding: "utf8" }); // prettier-ignore
  assert.equal(r.status, 4);
  assert.match(r.stderr, /^full-gate: sem is not installed, the gate runs directly without the queue\n$/); // prettier-ignore
});

test("real runs: SIGTERM while waiting prints did not run and exits 75", async () => {
  const env = fakeSemDir("exec sleep 30");
  const child = spawn(process.execPath, [CLI, "true"], {
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let err = "";
  await new Promise((resolve) => {
    child.stderr.on("data", (d) => {
      err += String(d);
      if (/waiting for a place/.test(err)) resolve(null);
    });
  });
  child.kill("SIGTERM");
  /** @type {number | null} */
  const code = await new Promise((resolve) => {
    child.on("close", (c) => {
      resolve(c);
    });
  });
  assert.equal(code, NOT_RUN);
  assert.match(err, /full-gate: stopped while waiting, the gate did not run\n$/);
});

test("the inner command quotes the paths for /bin/sh", () => {
  assert.equal(
    innerCommand("/a b/node", "/x/it's.js"),
    "exec '/a b/node' '/x/it'\\''s.js' --inner",
  );
});
