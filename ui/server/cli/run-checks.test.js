// runChecks: the child's code is passed on; a spawn error, a signal exit or an unknown name gives 1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";
import { runChecks } from "./run-checks.js";

/** A spawn stand-in: records its call and emits the given events on the next tick.
 * @param {(child: EventEmitter) => void} act */
function fakeSpawn(act) {
  /** @type {{ cmd: string, args: string[], opts: { env: NodeJS.ProcessEnv } }[]} */
  const calls = [];
  /** @param {string} cmd @param {string[]} args @param {{ env: NodeJS.ProcessEnv }} opts */
  const spawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    const child = new EventEmitter();
    setImmediate(() => {
      act(child);
    });
    return child;
  };
  return { spawn, calls };
}

const quiet = { log: () => {}, signals: new EventEmitter() };

test("validate goes through full-gate (the queue); test and test:onboarding run npm directly", async () => {
  const fake = fakeSpawn((c) => c.emit("close", 75, null));
  assert.equal(await runChecks("validate:run", { ...quiet, spawn: fake.spawn, env: {} }), 75);
  const fullGate = fileURLToPath(new URL("./full-gate.js", import.meta.url));
  assert.deepEqual(fake.calls[0]?.args, [fullGate, "npm", "run", "validate:run"]);
  assert.equal(fake.calls[0]?.cmd, process.execPath);
  for (const name of ["test:run", "test:onboarding:run"]) {
    const f = fakeSpawn((c) => c.emit("close", 0, null));
    await runChecks(name, { ...quiet, spawn: f.spawn, env: {} });
    assert.deepEqual([f.calls[0]?.cmd, ...(f.calls[0]?.args ?? [])], ["npm", "run", name]);
  }
});

test("a stop sent to the runner is passed on to the check", async () => {
  const signals = new EventEmitter();
  /** @type {string[]} */
  const killed = [];
  const fake = fakeSpawn((c) => {
    Object.assign(c, { kill: (/** @type {string} */ s) => killed.push(s) });
    signals.emit("SIGTERM");
    c.emit("close", 75, null);
  });
  assert.equal(await runChecks("validate:run", { log: () => {}, signals, spawn: fake.spawn, env: {} }), 75); // prettier-ignore
  assert.deepEqual(killed, ["SIGTERM"]);
});

test("the child's exit code is passed on and the env comes from checkEnv", async () => {
  const fake = fakeSpawn((c) => c.emit("close", 3, null));
  const env = { XENOMOON_PROJECT_SESSION: "1", XENOMOON_DOMAIN: "framework", PATH: "/bin" };
  assert.equal(await runChecks("test:run", { ...quiet, spawn: fake.spawn, env }), 3);
  const [call] = fake.calls;
  assert.ok(call);
  assert.deepEqual([call.cmd, ...call.args], ["npm", "run", "test:run"]);
  assert.equal(call.opts.env.XENOMOON_PROJECT_SESSION, undefined);
  assert.equal(call.opts.env.XENOMOON_DOMAIN, "webapp");
  assert.equal(call.opts.env.PATH, "/bin");
});

test("a spawn error gives 1", async () => {
  const fake = fakeSpawn((c) => {
    c.emit("error", new Error("ENOENT"));
    c.emit("close", -2, null);
  });
  assert.equal(await runChecks("validate:run", { ...quiet, spawn: fake.spawn, env: {} }), 1);
});

test("a signal exit gives 1", async () => {
  const fake = fakeSpawn((c) => c.emit("close", null, "SIGTERM"));
  assert.equal(await runChecks("test:onboarding:run", { ...quiet, spawn: fake.spawn, env: {} }), 1);
});

test("an unknown name is refused without spawning", async () => {
  const fake = fakeSpawn((c) => c.emit("close", 0, null));
  assert.equal(await runChecks("lint", { ...quiet, spawn: fake.spawn, env: {} }), 1);
  assert.equal(await runChecks(undefined, { ...quiet, spawn: fake.spawn, env: {} }), 1);
  assert.equal(fake.calls.length, 0);
});
