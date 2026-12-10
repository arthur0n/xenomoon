import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { makeStatusStream, RECHECK_MS } from "./status-stream.js";

/** A status the test edits; nothing ever notifies, so only the recheck timer can push. */
function source() {
  let current = { state: "working", sessions: 1, lastLine: "hi", at: "2026-01-01T00:00:00.000Z" };
  return {
    payload: () => ({ ...current }),
    /** @param {Partial<typeof current> & { since?: string }} patch */
    set(patch) {
      current = { ...current, ...patch };
    },
    subscribe: () => () => {},
  };
}

/** A response that records each `data:` frame it is sent. */
function fakeRes() {
  const res = Object.assign(new EventEmitter(), {
    /** @type {Record<string, unknown>[]} */
    events: [],
    writeHead: () => res,
    /** @param {string} chunk */
    write: (chunk) => {
      const parsed = /** @type {unknown} */ (JSON.parse(chunk.slice(6)));
      res.events.push(/** @type {Record<string, unknown>} */ (parsed));
      return true;
    },
    end: () => {
      res.emit("close");
    },
  });
  return res;
}

/** Replaces the global interval with a hand-fired one: `fire()` is one elapsed interval.
 * @param {import("node:test").TestContext} t */
function fakeInterval(t) {
  /** @type {{ fn: () => void, ms: number | undefined, unrefs: number }[]} */
  const timers = [];
  t.mock.method(
    globalThis,
    "setInterval",
    (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
      const h = { fn, ms, unrefs: 0, unref: () => ((h.unrefs += 1), h) };
      timers.push(h);
      return h;
    },
  );
  const clear = t.mock.method(globalThis, "clearInterval", () => {});
  const cleared = () => clear.mock.calls.map((c) => /** @type {unknown} */ (c.arguments[0]));
  return {
    timers,
    cleared,
    fire: () => {
      for (const h of timers) if (!cleared().includes(h)) h.fn();
    },
  };
}

/** @param {ReturnType<typeof source>} src */
function open(src) {
  const stream = makeStatusStream({ payload: src.payload, subscribe: src.subscribe });
  /** @param {ReturnType<typeof fakeRes>} res */
  const connect = (res) => {
    stream.handle(
      /** @type {import("node:http").IncomingMessage} */ (/** @type {unknown} */ ({ headers: {} })),
      /** @type {import("node:http").ServerResponse} */ (/** @type {unknown} */ (res)),
    );
    return res;
  };
  return { stream, connect };
}

test("recheck: a change made by time alone (working → stuck) reaches the stream on the next interval", (t) => {
  const clock = fakeInterval(t);
  const src = source();
  const res = open(src).connect(fakeRes());
  assert.equal(res.events.length, 1);
  src.set({ state: "stuck", since: "2026-01-01T00:00:00.000Z" });
  clock.fire();
  assert.equal(res.events.length, 2);
  assert.equal(res.events[1]?.state, "stuck");
  assert.equal(res.events[1]?.since, "2026-01-01T00:00:00.000Z");
  assert.equal(clock.timers[0]?.ms, RECHECK_MS);
  assert.equal(RECHECK_MS, 60 * 1000);
});

test("recheck: an interval with no change sends nothing, and the timer never keeps the process alive", (t) => {
  const clock = fakeInterval(t);
  const src = source();
  const res = open(src).connect(fakeRes());
  src.set({ at: "2026-01-01T00:01:00.000Z" });
  clock.fire();
  clock.fire();
  assert.equal(res.events.length, 1);
  assert.equal(clock.timers.length, 1);
  assert.equal(clock.timers[0]?.unrefs, 1);
});

test("recheck: one timer serves every stream and is cleared when the last stream closes", (t) => {
  const clock = fakeInterval(t);
  const src = source();
  const { connect } = open(src);
  const a = connect(fakeRes());
  const b = connect(fakeRes());
  assert.equal(clock.timers.length, 1);
  a.emit("close");
  assert.deepEqual(clock.cleared(), []);
  src.set({ state: "stuck" });
  clock.fire();
  assert.equal(b.events.at(-1)?.state, "stuck");
  src.set({ since: "2026-01-01T00:05:00.000Z" });
  clock.fire();
  assert.equal(b.events.at(-1)?.since, "2026-01-01T00:05:00.000Z", "a new since alone is a change");
  assert.equal(a.events.length, 1);
  b.emit("close");
  assert.deepEqual(clock.cleared(), [clock.timers[0]]);
});
