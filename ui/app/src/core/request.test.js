// request / postJSON: a 2xx or non-2xx JSON answer, a non-JSON answer, an unparsable body and a
// fetch that throws, never a throw; GET sends no init, POST the JSON body and header, DELETE its method.
import { test } from "node:test";
import assert from "node:assert/strict";
import { request, postJSON } from "./request.js";

/** @typedef {import("./request.js").Init} Init */

/** A fake fetch recording [url, init, argument count]; every call gets `reply()`.
 * @param {() => Promise<import("./request.js").Reply>} reply */
function fakeFetch(reply) {
  /** @type {[string, Init | undefined, number][]} */
  const calls = [];
  /** @param {[string, Init?]} args */
  const fetch = (...args) => {
    calls.push([args[0], args[1], args.length]);
    return reply();
  };
  return { fetch, calls };
}

/** @param {number} status @param {string | null} type @param {() => Promise<unknown>} json */
const reply = (status, type, json) => () =>
  Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (/** @type {string} */ n) => (n === "content-type" ? type : null) },
    json,
  });

const JSON_TYPE = "application/json; charset=utf-8";

void test("a 2xx JSON answer: ok, status, isJSON and the parsed body; GET sends no init", async () => {
  const f = fakeFetch(reply(200, JSON_TYPE, async () => ({ a: 1 })));
  const answer = await request(f.fetch, "/api/x");
  assert.ok(answer);
  assert.deepEqual([answer.ok, answer.status, answer.isJSON], [true, 200, true]);
  assert.deepEqual(await answer.read(), { ok: true, data: { a: 1 } });
  assert.deepEqual(f.calls, [["/api/x", undefined, 1]]);
});

void test("a non-2xx JSON answer: not ok, its status, its body still readable", async () => {
  const f = fakeFetch(reply(400, JSON_TYPE, async () => ({ error: "bad" })));
  const answer = await request(f.fetch, "/api/x");
  assert.ok(answer);
  assert.deepEqual([answer.ok, answer.status, answer.isJSON], [false, 400, true]);
  assert.deepEqual(await answer.read(), { ok: true, data: { error: "bad" } });
  assert.deepEqual(await postJSON(f.fetch, "/api/x", {}), { ok: true, data: { error: "bad" } });
});

void test("a non-JSON answer is not isJSON, and postJSON never reads its body", async () => {
  let reads = 0;
  const f = fakeFetch(
    reply(404, "text/plain", async () => {
      reads += 1;
      return "nope";
    }),
  );
  const answer = await request(f.fetch, "/api/x");
  assert.ok(answer);
  assert.equal(answer.isJSON, false);
  assert.deepEqual(await postJSON(f.fetch, "/api/x", {}), { ok: false });
  assert.equal(reads, 0);
  const bare = await request(async () => ({ json: async () => 1 }), "/api/x");
  assert.deepEqual(bare && [bare.ok, bare.status, bare.isJSON], [false, 0, false]);
});

void test("a body that fails to parse reads as { ok: false }, never a throw", async () => {
  const f = fakeFetch(reply(200, JSON_TYPE, () => Promise.reject(new SyntaxError("html"))));
  const answer = await request(f.fetch, "/api/x");
  assert.ok(answer);
  assert.deepEqual(await answer.read(), { ok: false });
  assert.deepEqual(await postJSON(f.fetch, "/api/x", {}), { ok: false });
});

void test("a fetch that rejects or throws is null (postJSON { ok: false }), never a throw", async () => {
  const rejects = () => Promise.reject(new Error("down"));
  const throws = () => {
    throw new Error("sync");
  };
  assert.equal(await request(rejects, "/api/x"), null);
  assert.equal(await request(throws, "/api/x"), null);
  assert.deepEqual(await postJSON(rejects, "/api/x", { a: 1 }), { ok: false });
});

void test("postJSON sends POST, the JSON content type and the JSON body", async () => {
  const f = fakeFetch(reply(200, JSON_TYPE, async () => ({ done: true })));
  assert.deepEqual(await postJSON(f.fetch, "/api/y", { a: [1, "b"] }), {
    ok: true,
    data: { done: true },
  });
  assert.deepEqual(f.calls, [
    [
      "/api/y",
      { method: "POST", headers: { "content-type": "application/json" }, body: '{"a":[1,"b"]}' },
      2,
    ],
  ]);
});

void test("a DELETE sends its method; a 404 answer keeps its status", async () => {
  const f = fakeFetch(reply(404, JSON_TYPE, async () => ({ deleted: false })));
  const answer = await request(f.fetch, "/api/s/1", { method: "DELETE" });
  assert.deepEqual(answer && [answer.ok, answer.status], [false, 404]);
  assert.deepEqual(f.calls, [["/api/s/1", { method: "DELETE" }, 2]]);
});
