// node:test coverage for broker-sweep.wire.js: the sweep and the register are fakes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { STOP_DEADLINE_MS, STOP_GRACE_MS, wireBrokerSweep } from "./broker-sweep.wire.js";

/** @typedef {import("./broker-sweep.js").SweepResult} SweepResult */
/** @param {(dir: string, deps?: object) => Promise<Pick<SweepResult, "outcome" | "reason">>} sweep */
function harness(sweep) {
  /** @type {{ dir: string, deps?: object }[]} */
  const calls = [];
  /** @type {Map<string, () => unknown>} */
  const steps = new Map();
  /** @type {string[]} */
  const lines = [];
  const deps = {
    sweep: /** @type {any} */ (
      async (/** @type {string} */ dir, /** @type {object | undefined} */ d) => {
        calls.push({ dir, deps: d });
        return sweep(dir, d);
      }
    ),
    register: (/** @type {string} */ name, /** @type {() => unknown} */ step) => {
      steps.set(name, step);
    },
    log: (/** @type {string} */ line) => {
      lines.push(line);
    },
  };
  return { calls, steps, lines, deps };
}

test("wireBrokerSweep sweeps the project folder at start and registers the stop sweep, both with alsoGone", async () => {
  const h = harness(async () => ({ outcome: "stopped", reason: "stopped 2 broker(s)" }));
  await wireBrokerSweep("/proj", h.deps);
  assert.deepEqual(h.calls, [{ dir: "/proj", deps: { alsoGone: true } }]);
  assert.deepEqual([...h.steps.keys()], ["codex-broker-sweep"]);
  assert.deepEqual(h.lines, ["codex: start broker sweep stopped: stopped 2 broker(s)"]);
  await h.steps.get("codex-broker-sweep")?.();
  assert.deepEqual(h.calls[1], {
    dir: "/proj",
    deps: { graceMs: STOP_GRACE_MS, deadlineMs: STOP_DEADLINE_MS, alsoGone: true },
  });
  assert.equal(h.lines[1], "codex: stop broker sweep stopped: stopped 2 broker(s)");
});

test("wireBrokerSweep logs a kept reason and stays silent when there is nothing", async () => {
  const kept = harness(async () => ({ outcome: "kept", reason: "live Claude process (pid 9)" }));
  await wireBrokerSweep("/proj", kept.deps);
  assert.deepEqual(kept.lines, ["codex: start broker sweep kept: live Claude process (pid 9)"]);
  const none = harness(async () => ({ outcome: "none", reason: "no Codex broker" }));
  await wireBrokerSweep("/proj", none.deps);
  assert.deepEqual(none.lines, []);
});

test("wireBrokerSweep logs a failing sweep and never rejects, at start or stop", async () => {
  const h = harness(async () => {
    throw new Error("ps gone");
  });
  assert.equal(await wireBrokerSweep("/proj", h.deps), null);
  assert.equal(await h.steps.get("codex-broker-sweep")?.(), null);
  assert.deepEqual(h.lines, [
    "codex: start broker sweep failed: ps gone",
    "codex: stop broker sweep failed: ps gone",
  ]);
});

test("the stop sweep's grace and whole deadline fit inside one shutdown step", async () => {
  const { DEFAULT_STEP_TIMEOUT_MS } = await import("../../core/shutdown.js");
  assert.ok(STOP_GRACE_MS < STOP_DEADLINE_MS);
  assert.ok(STOP_DEADLINE_MS < DEFAULT_STEP_TIMEOUT_MS);
});
