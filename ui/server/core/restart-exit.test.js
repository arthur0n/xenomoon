// node:test coverage for restart-exit.js: shutdown, respawn, exit and the keep-alive are fakes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeRestartExit } from "./restart-exit.js";

/** @param {boolean} supervised */
function harness(supervised) {
  /** @type {string[]} */
  const events = [];
  /** @type {(() => void)[]} */
  const pending = [];
  const finish = () => {
    for (const done of pending.splice(0)) done();
  };
  const go = makeRestartExit({
    supervised,
    runShutdown: () =>
      new Promise((resolve) => {
        events.push("shutdown:start");
        pending.push(() => {
          events.push("shutdown:done");
          resolve([]);
        });
      }),
    respawn: () => {
      events.push("respawn");
    },
    exit: (code) => {
      events.push(`exit:${code}`);
    },
    hold: () => {
      events.push("hold");
      return "h";
    },
    release: (h) => {
      events.push(`release:${String(h)}`);
    },
  });
  return {
    events,
    go,
    finish: () => {
      finish();
    },
  };
}

test("supervised restart awaits the shutdown steps, then exits 87 without respawning", async () => {
  const h = harness(true);
  const done = h.go();
  await Promise.resolve();
  assert.deepEqual(h.events, ["hold", "shutdown:start"]);
  h.finish();
  await done;
  assert.deepEqual(h.events, ["hold", "shutdown:start", "shutdown:done", "release:h", "exit:87"]);
});

test("bare restart awaits the shutdown steps, then respawns and exits 0, once", async () => {
  const h = harness(false);
  const first = h.go();
  const second = h.go();
  h.finish();
  await Promise.all([first, second]);
  assert.deepEqual(h.events, [
    "hold",
    "shutdown:start",
    "shutdown:done",
    "release:h",
    "respawn",
    "exit:0",
  ]);
});
