// makeAgents: a non-empty list is stored, anything else keeps it, the newest load wins.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeAgents } from "./agents-data.js";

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
