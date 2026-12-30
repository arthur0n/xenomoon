// full-gate (#337): the gate's words reach the gate unchanged, queued and direct; its code is passed
// through; it says when it waits and when the gate starts; ended before the start is "did not run"
// (75); inside a gate, on CI and without GNU parallel's sem it runs directly. Every test uses a
// FAKE sem, a temp home and a PATH that is a temp folder it controls: never a system folder, so a
// real sem on the machine (a Mac, the CI runner's /usr/bin/sem) is never found or entered.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"; // prettier-ignore
import { setTimeout as sleep } from "node:timers/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { NOT_RUN, SEM_ARGS, SWEEP_MS, WAIT_LINE_MS, clearDeadPlaces, innerCommand, onCI, queueHome, runFullGate } from "./full-gate.js"; // prettier-ignore
import { KILL_AFTER_MS, MARKER, OWNER_VAR, STARTED_SIGNAL, WORDS_VAR, runInner, watchedChain } from "./full-gate.inner.js"; // prettier-ignore

const CLI = fileURLToPath(new URL("./full-gate.js", import.meta.url));

/** A spawn stand-in: records its calls; `act` runs on the next tick with the child.
 * @param {(child: EventEmitter & { killed: string[] }) => void} [act] */
function fakeSpawn(act = () => {}) {
  /** @type {{ cmd: string, args: string[], opts: { env?: NodeJS.ProcessEnv, detached?: boolean, stdio?: unknown } }[]} */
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

/** The deps of a queued run with fakes only (no real group is ever stopped).
 * @param {import("./full-gate.js").Deps} extra */
const queued = (extra) => ({
  ...{ env: {}, sem: "/x/sem", log: () => {}, signals: new EventEmitter() },
  ...{ home: testTempDir("xm-full-gate-home-"), groupStop: async () => {} },
  ...extra,
});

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

test("CI counts only when set to something but false or 0: CI=false and CI=0 queue", async () => {
  for (const v of ["true", "1", "yes"]) assert.equal(onCI(v), true, v);
  for (const v of [undefined, "", "false", "FALSE", "0", " 0 "]) assert.equal(onCI(v), false, String(v)); // prettier-ignore
  for (const CI of ["false", "0"]) {
    const fake = fakeSpawn((c) => c.emit("close", 0, null));
    await runFullGate(["x"], queued({ env: { CI }, spawn: fake.spawn }));
    assert.equal(fake.calls[0]?.cmd, "/x/sem", `CI=${CI} queues`);
  }
});

test("queued: sem gets the one queue's call in its own group, stdin closed, the words in the environment", async () => {
  const home = testTempDir("xm-full-gate-home-");
  const fake = fakeSpawn((c) => c.emit("close", 0, null));
  const l = lines();
  const code = await runFullGate(WORDS, queued({
    ...{ env: { PATH: "/bin" }, spawn: fake.spawn, log: l.log, home },
    ...{ node: "/n/node", script: "/s/full gate.js", pid: 77 },
  })); // prettier-ignore
  assert.equal(code, NOT_RUN);
  const [call] = fake.calls;
  assert.equal(call?.cmd, "/x/sem");
  assert.deepEqual(call?.args, [...SEM_ARGS, "exec '/n/node' '/s/full gate.js' --inner"]);
  assert.deepEqual(SEM_ARGS, ["--plain", "--fg", "--id", "xenomoon-gate", "--jobs", "2", "--ungroup"]); // prettier-ignore
  assert.equal(call?.opts.detached, true);
  assert.deepEqual(call?.opts.stdio, ["ignore", "inherit", "inherit"]);
  const env = call?.opts.env ?? {};
  assert.equal(env.PARALLEL_HOME, queueHome(home));
  assert.equal(env.PARALLEL_HOME, join(home, ".xenomoon", "gate-queue"));
  assert.deepEqual(JSON.parse(env[WORDS_VAR] ?? ""), WORDS);
  assert.equal(env[OWNER_VAR], "77");
  assert.match(l.out[0] ?? "", /^full-gate: waiting for a place in the gate queue \(2 at a time\)/);
});

test("after the start the gate's code is passed through, a fail and a 255 too; the group is stopped after sem", async () => {
  for (const want of [0, 1, 3, 255]) {
    const signals = new EventEmitter();
    /** @type {number[]} */
    const stopped = [];
    const fake = fakeSpawn((c) => {
      signals.emit(STARTED_SIGNAL);
      c.emit("close", want, null);
    });
    const code = await runFullGate(["x"], queued({ spawn: fake.spawn, signals, groupStop: async (g) => void stopped.push(g) })); // prettier-ignore
    assert.equal(code, want);
    assert.deepEqual(stopped, [4242]);
  }
});

test("sem ended before the start notice, whatever its code (INT to a waiting sem: 255): did not run, 75", async () => {
  for (const [code, signal] of /** @type {[number | null, string | null][]} */ ([
    [255, null],
    [1, null],
    [0, null],
    [null, "SIGKILL"],
  ])) {
    // prettier-ignore
    const l = lines();
    const fake = fakeSpawn((c) => c.emit("close", code, signal));
    assert.equal(await runFullGate(["x"], queued({ spawn: fake.spawn, log: l.log })), NOT_RUN);
    assert.equal(l.out.at(-1), "full-gate: stopped while waiting, the gate did not run");
  }
  const signals = new EventEmitter();
  const fake = fakeSpawn();
  const done = runFullGate(["x"], queued({ spawn: fake.spawn, signals }));
  signals.emit(STARTED_SIGNAL);
  fake.children[0]?.emit("close", null, "SIGKILL");
  assert.equal(await done, 137);
});

test("a line every 5 minutes with the time waited, none once the gate started", async () => {
  /** @type {Record<number, () => void>} */
  const ticks = {};
  let t = 1_000_000;
  const signals = new EventEmitter();
  const l = lines();
  const fake = fakeSpawn();
  const done = runFullGate(["x"], queued({
    ...{ spawn: fake.spawn, log: l.log, signals, now: () => t },
    every: (ms, fn) => ((ticks[ms] = fn), () => {}),
  })); // prettier-ignore
  const line = () => ticks[WAIT_LINE_MS]?.();
  t += 5 * 60_000;
  line();
  t += 5 * 60_000;
  line();
  signals.emit(STARTED_SIGNAL);
  t += 5 * 60_000;
  line();
  fake.children[0]?.emit("close", 0, null);
  assert.equal(await done, 0);
  assert.equal(WAIT_LINE_MS, 300000);
  assert.deepEqual(l.out.slice(1), [
    "full-gate: still waiting for a place, 5 min so far",
    "full-gate: still waiting for a place, 10 min so far",
  ]);
});

/** A queue folder with places `<pid>@<host>` and sem's own `id-` file. @param {string[]} names */
function queueWith(names) {
  const home = testTempDir("xm-full-gate-dead-");
  const dir = join(queueHome(home), "semaphores", "id-xenomoon-gate");
  mkdirSync(dir, { recursive: true });
  for (const n of names) writeFileSync(join(dir, n), "");
  return { home, dir };
}

test("dead places are removed whatever their host name; live ones and the id file stay", () => {
  const { home, dir } = queueWith(["111@other-host", "222@this-host", "333@x.local", "id-xenomoon-gate"]); // prettier-ignore
  assert.equal(
    clearDeadPlaces(queueHome(home), (pid) => pid === 222),
    2,
  );
  assert.deepEqual(readdirSync(dir).sort(), ["222@this-host", "id-xenomoon-gate"]);
  assert.equal(
    clearDeadPlaces(join(home, "none"), () => false),
    0,
  );
});

test("full-gate clears dead places before it waits and while it waits, not once the gate started", async () => {
  const { home, dir } = queueWith(["111@other-host", "id-xenomoon-gate"]);
  /** @type {Record<number, () => void>} */
  const ticks = {};
  const signals = new EventEmitter();
  const fake = fakeSpawn();
  const done = runFullGate(["x"], queued({
    ...{ home, spawn: fake.spawn, signals, alive: (pid) => pid === 9 },
    every: (ms, fn) => ((ticks[ms] = fn), () => {}),
  })); // prettier-ignore
  assert.deepEqual(readdirSync(dir), ["id-xenomoon-gate"], "before it waits");
  writeFileSync(join(dir, "112@renamed-host"), "");
  ticks[SWEEP_MS]?.();
  assert.deepEqual(readdirSync(dir), ["id-xenomoon-gate"], "while it waits");
  signals.emit(STARTED_SIGNAL);
  writeFileSync(join(dir, "113@renamed-host"), "");
  ticks[SWEEP_MS]?.();
  assert.ok(existsSync(join(dir, "113@renamed-host")), "not after the start");
  fake.children[0]?.emit("close", 0, null);
  assert.equal(await done, 0);
});

test("stopped while waiting: sem gets SIGINT, the gate did not run, code 75", async () => {
  for (const sig of ["SIGTERM", "SIGINT"]) {
    const signals = new EventEmitter();
    const l = lines();
    const fake = fakeSpawn();
    const done = runFullGate(["x"], queued({ spawn: fake.spawn, log: l.log, signals }));
    signals.emit(sig);
    const sem = fake.children[0];
    assert.deepEqual(sem?.killed, ["SIGINT"]);
    sem?.emit("close", 255, null);
    assert.equal(await done, NOT_RUN);
    assert.equal(l.out.at(-1), "full-gate: stopped while waiting, the gate did not run");
  }
});

/** The deps of an inner step with fakes; `dead` pids are gone. @param {Set<number>} dead */
function innerDeps(dead) {
  /** @type {(() => void)[]} */
  const ticks = [];
  /** @type {[number, string][]} */
  const told = [];
  /** @type {string[]} */
  const sent = [];
  /** @type {[number, () => void][]} */
  const timers = [];
  /** @type {number[]} */
  const recorded = [];
  const l = lines();
  const fake = fakeSpawn();
  const env = { [WORDS_VAR]: JSON.stringify(WORDS), [OWNER_VAR]: "50", PATH: "/p", PARALLEL_HOME: "/q", PARALLEL_SHELL: "/bin/sh" }; // prettier-ignore
  const deps = /** @type {import("./full-gate.inner.js").InnerDeps} */ ({
    ...{ env, spawn: fake.spawn, log: l.log, signals: new EventEmitter(), ppid: 60 },
    ...{ parent: (/** @type {number} */ pid) => (pid === 60 ? 50 : null), alive: (/** @type {number} */ pid) => !dead.has(pid) }, // prettier-ignore
    ...{ notify: (/** @type {number} */ pid, /** @type {string} */ sig) => told.push([pid, sig]), killGroup: (/** @type {string} */ sig) => sent.push(sig) }, // prettier-ignore
    every: (/** @type {number} */ _ms, /** @type {() => void} */ fn) => (ticks.push(fn), () => {}),
    later: (/** @type {number} */ ms, /** @type {() => void} */ fn) => (timers.push([ms, fn]), () => {}), // prettier-ignore
    group: (/** @type {number} */ pid) => (pid === 50 ? 11 : 77),
    record: (/** @type {number} */ g) => recorded.push(g),
  });
  return { deps, ticks, told, sent, timers, recorded, l, fake };
}

test("the inner step runs the words with the marker, without the queue's sem settings, and tells full-gate", async () => {
  const s = innerDeps(new Set());
  const done = runInner(s.deps);
  const [call] = s.fake.calls;
  assert.deepEqual([call?.cmd, ...(call?.args ?? [])], WORDS);
  const env = call?.opts.env ?? {};
  assert.equal(env[MARKER], "1");
  assert.equal(env.PATH, "/p");
  for (const name of [WORDS_VAR, OWNER_VAR, "PARALLEL_HOME", "PARALLEL_SHELL"]) assert.equal(env[name], undefined, name); // prettier-ignore
  assert.notEqual(call?.opts.detached, true, "the gate stays in the inner step's group");
  assert.deepEqual(s.told, [[50, STARTED_SIGNAL]]);
  assert.deepEqual(s.recorded, [77], "its job group is recorded for full-gate");
  assert.match(s.l.out[0] ?? "", /^full-gate: the gate starts: npm run a b "q" \*$/);
  s.fake.children[0]?.emit("close", 0, null);
  assert.equal(await done, 0);
  assert.deepEqual(s.sent, [], "a normal end sends nothing to the group (sem is in it)");
});

test("the inner step stops its group when a watched process dies: TERM, then KILL later", async () => {
  /** @type {Set<number>} */
  const dead = new Set();
  const s = innerDeps(dead);
  const done = runInner(s.deps);
  s.ticks[0]?.();
  assert.deepEqual(s.sent, []);
  dead.add(60);
  s.ticks[0]?.();
  s.ticks[0]?.();
  assert.deepEqual(s.sent, ["SIGTERM"]);
  assert.equal(s.timers[0]?.[0], KILL_AFTER_MS);
  s.timers[0]?.[1]();
  assert.deepEqual(s.sent, ["SIGTERM", "SIGKILL"]);
  s.fake.children[0]?.emit("close", null, "SIGKILL");
  assert.equal(await done, 137);
});

test("a stop that has begun keeps its KILL after the main process closed, for what is left of the group", async () => {
  /** @type {Set<number>} */
  const dead = new Set();
  const s = innerDeps(dead);
  let cancelled = 0;
  /** @type {(() => void)[]} */
  const fire = [];
  s.deps.later = (_ms, fn) => {
    fire.push(fn);
    return () => {
      cancelled++;
    };
  };
  const done = runInner(s.deps);
  dead.add(50);
  s.ticks[0]?.();
  assert.deepEqual(s.sent, ["SIGTERM"]);
  s.fake.children[0]?.emit("close", null, "SIGTERM");
  assert.equal(await done, 143);
  assert.equal(cancelled, 0, "the KILL is not cancelled");
  fire[0]?.();
  assert.deepEqual(s.sent, ["SIGTERM", "SIGKILL"]);
});

test("the start notice cannot reach full-gate: it is gone, the gate does not run", async () => {
  const s = innerDeps(new Set());
  s.deps.notify = () => {
    throw new Error("ESRCH");
  };
  assert.equal(await runInner(s.deps), NOT_RUN);
  assert.equal(s.fake.calls.length, 0);
  assert.deepEqual(s.l.out, ["full-gate: the full-gate that queued this gate is gone, the gate did not run"]); // prettier-ignore
});

test("the inner step does not start the gate when the full-gate that queued it is gone", async () => {
  const s = innerDeps(new Set([50]));
  assert.equal(await runInner(s.deps), NOT_RUN);
  assert.equal(s.fake.calls.length, 0);
  assert.deepEqual(s.told, []);
  assert.match(s.l.out[0] ?? "", /the full-gate that queued this gate is gone, the gate did not run/); // prettier-ignore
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

test("the inner command quotes the paths for /bin/sh", () => {
  assert.equal(
    innerCommand("/a b/node", "/x/it's.js"),
    "exec '/a b/node' '/x/it'\\''s.js' --inner",
  );
});

// ── real processes with a fake sem ──────────────────────────────────────────

/** Answers `--version` as GNU parallel's sem does. */
const GNU = 'case "$1" in --version) echo "GNU parallel 20261222"; exit 0;; esac';
/** Runs its last argument with /bin/sh, as sem runs its command. */
const RUNS_LAST = `${GNU}\nfor a; do last=$a; done\nexec /bin/sh -c "$last"`;
/** As RUNS_LAST, but the job runs in a process group of its own, as real sem starts its jobs. */
const JOB_GROUP = `${GNU}\nfor a; do last=$a; done\nset -m\n/bin/sh -c "$last" &\nwait $!`;
const ECHO = "process.stdout.write(JSON.stringify(process.argv.slice(1)))";

/** A temp folder with a fake `sem` (a sh script) and a temp home. The PATH is that folder alone.
 * @param {string} body */
function fakeSemDir(body) {
  const dir = testTempDir("xm-full-gate-sem-");
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "sem"), `#!/bin/sh\n${body}\n`);
  chmodSync(join(dir, "bin", "sem"), 0o755);
  mkdirSync(join(dir, "home"));
  return { dir, env: { PATH: join(dir, "bin"), HOME: join(dir, "home") } };
}

/** @param {number} pid */
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("real runs: quotes, a space and a * reach the gate the same queued and direct", () => {
  const { env } = fakeSemDir(RUNS_LAST);
  const words = [process.execPath, "-e", ECHO, "a b", '"q"', "*", "it's"];
  const q = spawnSync(process.execPath, [CLI, ...words], { env, encoding: "utf8" });
  const direct = spawnSync(process.execPath, [CLI, ...words], { env: { ...env, CI: "true" }, encoding: "utf8" }); // prettier-ignore
  assert.equal(q.status, 0, q.stderr);
  assert.deepEqual(JSON.parse(q.stdout), ["a b", '"q"', "*", "it's"]);
  assert.equal(direct.stdout, q.stdout);
  assert.match(q.stderr, /waiting for a place[^\n]*\nfull-gate: the gate starts: /);
  assert.match(direct.stderr, /CI is set, the gate runs directly/);
});

test("real runs: the exit code is passed through queued, pass and fail", () => {
  const { env } = fakeSemDir(RUNS_LAST);
  for (const want of [0, 3]) {
    const r = spawnSync(process.execPath, [CLI, process.execPath, "-e", `process.exit(${want})`], { env, encoding: "utf8" }); // prettier-ignore
    assert.equal(r.status, want, r.stderr);
  }
});

test("real runs: without sem, or with another tool named sem, the gate runs directly and says so", () => {
  const empty = testTempDir("xm-full-gate-nobin-");
  const other = fakeSemDir("echo other tool; exit 1");
  for (const [env, why] of /** @type {[NodeJS.ProcessEnv, string][]} */ ([
    [{ PATH: empty, HOME: empty }, "sem is not installed"],
    [other.env, "the sem on the PATH is not GNU parallel's"],
  ])) {
    const r = spawnSync(process.execPath, [CLI, process.execPath, "-e", "process.exit(4)"], { env, encoding: "utf8" }); // prettier-ignore
    assert.equal(r.status, 4, r.stderr);
    assert.equal(r.stderr, `full-gate: ${why}, the gate runs directly without the queue\n`);
  }
});

/** Starts the CLI and resolves once its stderr matched. @param {string[]} args
 * @param {NodeJS.ProcessEnv} env @param {RegExp} until */
async function startCli(args, env, until) {
  const child = spawn(process.execPath, [CLI, ...args], { env, stdio: ["ignore", "ignore", "pipe"] }); // prettier-ignore
  let err = "";
  await new Promise((resolve) => {
    child.stderr.on("data", (d) => {
      err += String(d);
      if (until.test(err)) resolve(null);
    });
  });
  /** @type {Promise<number | null>} */
  // `exit`, not `close`: a gate left running would hold the stderr pipe open.
  const closed = new Promise((resolve) => {
    child.on("exit", (c) => {
      resolve(c);
    });
  });
  return { child, closed, err: () => err };
}

test("real runs: SIGTERM while waiting prints did not run and exits 75", async () => {
  const { env } = fakeSemDir(`${GNU}\nexec /bin/sleep 30`);
  const run = await startCli([process.execPath, "-e", "0"], env, /waiting for a place/);
  run.child.kill("SIGTERM");
  assert.equal(await run.closed, NOT_RUN);
  assert.match(run.err(), /full-gate: stopped while waiting, the gate did not run\n$/);
});

/** Polls until `fn` holds, up to `ms` (5 s). @param {() => boolean} fn @param {number} [ms] */
async function until(fn, ms = 5000) {
  for (let i = 0; i < ms / 50 && !fn(); i++) await sleep(50);
  return fn();
}

test("real runs: a KILL of the inner step (in sem's job group) stops the gate within 2 s; what the gate leaves is stopped", async () => {
  const { dir, env } = fakeSemDir(JOB_GROUP);
  const pidFile = join(dir, "pids");
  // The gate writes its pid and its parent's (the inner step), then waits.
  const gate = `require("fs").writeFileSync(process.argv[1], process.pid + " " + process.ppid); setInterval(() => {}, 1000)`; // prettier-ignore
  const run = await startCli([process.execPath, "-e", gate, pidFile], env, /the gate starts/);
  assert.ok(await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").includes(" ")));
  const [gatePid, innerPid] = readFileSync(pidFile, "utf8").split(" ").map(Number);
  process.kill(innerPid ?? 0, "SIGKILL");
  assert.equal(await run.closed, 137);
  const gone = await until(() => !alive(gatePid ?? 0), 2000);
  if (!gone) process.kill(gatePid ?? 0, "SIGKILL");
  assert.ok(gone, "the gate is gone");
  // A gate whose main process ends: its background child is stopped once sem ended.
  const bgFile = join(dir, "bg");
  const r = spawnSync(process.execPath, [CLI, "/bin/sh", "-c", '/bin/sleep 30 & echo $! > "$0"; exit 4', bgFile], { env, encoding: "utf8" }); // prettier-ignore
  assert.equal(r.status, 4, r.stderr);
  const bg = Number(readFileSync(bgFile, "utf8").trim());
  const bgGone = await until(() => !alive(bg));
  if (!bgGone) process.kill(bg, "SIGKILL");
  assert.ok(bgGone, "the background child is gone");
});
