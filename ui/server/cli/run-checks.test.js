// runChecks: the child's code is passed on; a spawn error, a signal exit or an unknown name gives 1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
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

const quiet = { log: () => {} };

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
