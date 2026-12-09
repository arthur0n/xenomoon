import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createShutdown } from "./shutdown.js";
import { killOnExit, stopGatewayAndWait } from "../integrations/hermes/hermes-gateway.js";

/** A process-like signal source, an exit recorder and a shutdown path bound to both.
 * @param {number} [stepTimeoutMs] */
function harness(stepTimeoutMs = 200) {
  const proc = new EventEmitter();
  /** @type {number[]} */
  const exits = [];
  /** @type {string[]} */
  const logs = [];
  /** @type {() => void} */
  let exited = () => {};
  const exitedP = new Promise((resolve) => {
    exited = () => {
      resolve(undefined);
    };
  });
  const sd = createShutdown({
    proc,
    exit: (code) => {
      exits.push(code);
      exited();
    },
    stepTimeoutMs,
    log: (line) => logs.push(line),
  });
  return { proc, exits, logs, exitedP, sd };
}

test("SIGTERM runs every step once in order, awaited, then exits 0", async () => {
  const h = harness();
  /** @type {string[]} */
  const ran = [];
  h.sd.registerShutdownStep("a", async () => {
    await new Promise((r) => setTimeout(r, 20));
    ran.push("a");
  });
  h.sd.registerShutdownStep("b", () => {
    ran.push("b");
  });
  h.proc.emit("SIGTERM");
  await h.exitedP;
  assert.deepEqual(ran, ["a", "b"]);
  assert.deepEqual(h.exits, [0]);
});

test("SIGINT takes the same path and exits 0", async () => {
  const h = harness();
  let ran = 0;
  h.sd.registerShutdownStep("a", () => {
    ran++;
  });
  h.proc.emit("SIGINT");
  await h.exitedP;
  assert.equal(ran, 1);
  assert.deepEqual(h.exits, [0]);
});

test("a throwing step and a hung step do not stop the next one", async () => {
  const h = harness(50);
  /** @type {string[]} */
  const ran = [];
  h.sd.registerShutdownStep("throws", () => {
    throw new Error("boom");
  });
  h.sd.registerShutdownStep("hangs", () => new Promise(() => {}));
  h.sd.registerShutdownStep("last", () => {
    ran.push("last");
  });
  h.proc.emit("SIGTERM");
  await h.exitedP;
  assert.deepEqual(ran, ["last"]);
  assert.deepEqual(h.exits, [0]);
  assert.deepEqual(h.logs, [
    "shutdown: step throws failed: boom",
    "shutdown: step hangs timed out",
  ]);
});

test("runShutdown runs the steps once, returns their outcomes and does not exit", async () => {
  const h = harness();
  let ran = 0;
  h.sd.registerShutdownStep("a", () => {
    ran++;
  });
  const first = await h.sd.runShutdown();
  const second = await h.sd.runShutdown();
  assert.deepEqual(first, [{ name: "a", outcome: "ok" }]);
  assert.equal(second, first);
  assert.equal(ran, 1);
  assert.deepEqual(h.exits, []);
});

test("listeners are installed once, only on the first registration", () => {
  const h = harness();
  assert.equal(h.proc.listenerCount("SIGTERM"), 0);
  h.sd.registerShutdownStep("a", () => {});
  h.sd.registerShutdownStep("b", () => {});
  h.sd.install();
  assert.equal(h.proc.listenerCount("SIGTERM"), 1);
  assert.equal(h.proc.listenerCount("SIGINT"), 1);
});

test("an unregistered step does not run", async () => {
  const h = harness();
  let ran = 0;
  const off = h.sd.registerShutdownStep("a", () => {
    ran++;
  });
  off();
  await h.sd.runShutdown();
  assert.equal(ran, 0);
});

/** A child-process stand-in: kill() records the signal and emits exit. */
function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    killed: false,
    /** @type {number | null} */ exitCode: null,
    /** @type {string | null} */ signalCode: null,
    /** @type {string[]} */ signals: [],
    /** @param {string} sig */
    kill(sig) {
      child.signals.push(sig);
      child.killed = true;
      setImmediate(() => {
        child.signalCode = sig;
        child.emit("exit", null, sig);
      });
      return true;
    },
  });
  return child;
}

test("hermes: SIGTERM stops the gateway through the shutdown path and exits 0", async () => {
  const h = harness();
  const child = fakeChild();
  const proc = new EventEmitter();
  killOnExit(/** @type {any} */ (child), { proc, register: h.sd.registerShutdownStep });
  h.proc.emit("SIGTERM");
  await h.exitedP;
  assert.deepEqual(child.signals, ["SIGTERM"]);
  assert.equal(child.signalCode, "SIGTERM");
  assert.deepEqual(h.exits, [0]);
  // The gateway no longer owns any signal or the exit.
  assert.equal(proc.listenerCount("SIGTERM"), 0);
  assert.equal(proc.listenerCount("SIGINT"), 0);
});

test("hermes: a direct process exit still kills the gateway synchronously", () => {
  const child = fakeChild();
  const proc = new EventEmitter();
  killOnExit(/** @type {any} */ (child), { proc, register: () => {} });
  proc.emit("exit", 1);
  assert.deepEqual(child.signals, ["SIGTERM"]);
});

test("hermes: stopping a gateway that already exited sends no signal", async () => {
  const child = fakeChild();
  child.exitCode = 0;
  await stopGatewayAndWait(/** @type {any} */ (child));
  assert.deepEqual(child.signals, []);
});
