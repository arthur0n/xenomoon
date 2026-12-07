import { test } from "node:test";
import assert from "node:assert/strict";
import { makeUsage } from "./usage-data.js";

/** @param {() => Promise<{ ok: boolean, json: () => Promise<unknown> }>} answer */
const loader = (answer) => {
  /** @type {string[]} */
  const urls = [];
  const u = makeUsage({
    fetch: (url) => {
      urls.push(url);
      return answer();
    },
  });
  return { u, urls };
};

void test("an ok object answer is { ok: true, data } from GET /api/usage", async () => {
  const body = { hitRate: 50 };
  const { u, urls } = loader(async () => ({ ok: true, json: async () => body }));
  assert.deepEqual(await u.load(), { ok: true, data: body });
  assert.deepEqual(urls, ["/api/usage"]);
});

void test("a non-ok answer is { ok: false } even with an object body", async () => {
  const { u } = loader(async () => ({ ok: false, json: async () => ({ hitRate: 1 }) }));
  assert.deepEqual(await u.load(), { ok: false });
});

void test("a rejected fetch is { ok: false }, not a throw", async () => {
  const { u } = loader(() => Promise.reject(new Error("down")));
  assert.deepEqual(await u.load(), { ok: false });
});

void test("a non-object body (null, number) is { ok: false }", async () => {
  for (const body of [null, 42]) {
    const { u } = loader(async () => ({ ok: true, json: async () => body }));
    assert.deepEqual(await u.load(), { ok: false });
  }
});
