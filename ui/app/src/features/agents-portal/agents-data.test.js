// makeAgents: a non-empty list is stored, anything else keeps it, the newest load wins; the poller
// loads at once, after 15 s, then every 2 min, never doubles its timers and clears both on dispose.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  makeAgents,
  makeAgentsPoller,
  FIRST_REFRESH_MS,
  REFRESH_INTERVAL_MS,
} from "./agents-data.js";

/** @param {string} id */
const agent = (id) =>
  /** @type {import("./agents-data.js").AgentDescriptor} */ (/** @type {unknown} */ ({ id }));

/** @param {unknown} body */
const answer = (body) => () => Promise.resolve({ json: () => Promise.resolve(body) });

/** A fake fetch recording urls; answers in order.
 * @param {(() => Promise<{ json: () => Promise<unknown> }>)[]} answers */
function fakeFetch(answers) {
  /** @type {string[]} */
  const calls = [];
  /** @param {string} url */
  const fetch = (url) => {
    calls.push(url);
    const next = answers[calls.length - 1];
    if (!next) throw new Error("fakeFetch: no answers");
    return next();
  };
  return { fetch, calls };
}

void test("a usable answer is stored and returned; null before it", async () => {
  const list = [agent("hermes"), agent("codex")];
  const f = fakeFetch([answer(list)]);
  const a = makeAgents({ fetch: f.fetch });
  assert.equal(a.api.getState().catalog, null);
  assert.equal(await a.load(), list);
  assert.equal(a.api.getState().catalog, list);
  assert.deepEqual(f.calls, ["/api/agents"]);
});

void test("a rejected, unparsable or non-list answer is null, an empty one []; both keep the stored catalog", async () => {
  const f = fakeFetch([
    answer([agent("hermes")]),
    () => Promise.reject(new Error("down")),
    () => Promise.resolve({ json: () => Promise.reject(new SyntaxError("html")) }),
    answer({ nope: 1 }),
    answer([]),
  ]);
  const a = makeAgents({ fetch: f.fetch });
  await a.load();
  const kept = a.api.getState().catalog;
  for (let i = 0; i < 3; i += 1) assert.equal(await a.load(), null);
  assert.deepEqual(await a.load(), []);
  assert.equal(f.calls.length, 5);
  assert.equal(a.api.getState().catalog, kept);
});

void test("two overlapping loads finishing in reverse order: the older answer is dropped", async () => {
  /** @type {((body: unknown) => void)[]} */
  const settle = [];
  const fetch = () =>
    /** @type {Promise<{ json: () => Promise<unknown> }>} */ (
      new Promise((resolve) => {
        settle.push((body) => {
          resolve({ json: () => Promise.resolve(body) });
        });
      })
    );
  const a = makeAgents({ fetch });
  const older = a.load();
  const newer = a.load();
  const fresh = [agent("new")];
  settle[1]?.(fresh);
  await newer;
  settle[0]?.([agent("old")]);
  await older;
  assert.equal(a.api.getState().catalog, fresh);
});

/** Fake timers recording every set and clear; `fire` runs the callback of a handle. */
function fakeTimers() {
  /** @type {{ kind: string, ms: number, fn: () => void, cleared: boolean }[]} */
  const timers = [];
  /** @param {string} kind */
  const set = (kind) => (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
    timers.push({ kind, ms, fn, cleared: false });
    return timers.length - 1;
  };
  const clear = (/** @type {unknown} */ h) => {
    const t = timers[/** @type {number} */ (h)];
    if (t) t.cleared = true;
  };
  return {
    timers,
    deps: {
      setTimeout: set("timeout"),
      setInterval: set("interval"),
      clearTimeout: clear,
      clearInterval: clear,
    },
  };
}

void test("start loads at once, once more after 15 s, then every 2 min; twice adds nothing", () => {
  let loads = 0;
  const t = fakeTimers();
  const p = makeAgentsPoller({ ...t.deps, load: () => Promise.resolve(loads++) });
  p.start();
  p.start();
  assert.equal(loads, 1);
  assert.deepEqual(
    t.timers.map((x) => [x.kind, x.ms]),
    [
      ["timeout", FIRST_REFRESH_MS],
      ["interval", REFRESH_INTERVAL_MS],
    ],
  );
  assert.equal(FIRST_REFRESH_MS, 15_000);
  assert.equal(REFRESH_INTERVAL_MS, 120_000);
  for (const x of t.timers) x.fn();
  assert.equal(loads, 3);
});

void test("dispose clears both timers", () => {
  const t = fakeTimers();
  const p = makeAgentsPoller({ ...t.deps, load: () => Promise.resolve() });
  p.start();
  p.dispose();
  assert.deepEqual(
    t.timers.map((x) => x.cleared),
    [true, true],
  );
});
