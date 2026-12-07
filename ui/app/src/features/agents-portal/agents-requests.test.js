// makeAgentRequests: each request is the old page's postJSON (POST, JSON content-type, JSON body,
// encoded agent id); any JSON answer passes through whatever its status; a rejected fetch or a
// non-JSON answer resolves to { ok: false }.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeAgentRequests } from "./agents-requests.js";

/** @typedef {import("./agents-requests.js").PostInit} PostInit */

/** A fake fetch recording [url, init]; every call gets the same answer.
 * @param {() => Promise<{ status: number, headers: { get(name: string): string | null }, json: () => Promise<unknown> }>} answer */
function fakeFetch(answer) {
  /** @type {[string, PostInit][]} */
  const calls = [];
  /** @param {string} url @param {PostInit} init */
  const fetch = (url, init) => {
    calls.push([url, init]);
    return answer();
  };
  return { fetch, calls };
}

/** @param {unknown} body @param {number} [status] @param {string} [type] */
const reply =
  (body, status = 200, type = "application/json; charset=utf-8") =>
  () =>
    Promise.resolve({
      status,
      headers: { get: (/** @type {string} */ n) => (n === "content-type" ? type : null) },
      json: () => Promise.resolve(body),
    });

const JSON_HEADERS = { "content-type": "application/json" };

void test("every request sends POST, the JSON content-type and the JSON body to its path", async () => {
  const f = fakeFetch(reply({ ok: true }));
  const r = makeAgentRequests({ fetch: f.fetch });
  await r.check("a b/c", { url: "http://x" });
  await r.auth("hermes", true);
  await r.setup("codex");
  await r.save({ hermes: { enabled: true } });
  await r.restart();
  assert.deepEqual(f.calls, [
    [
      "/api/agents/a%20b%2Fc/check",
      { method: "POST", headers: JSON_HEADERS, body: '{"url":"http://x"}' },
    ],
    ["/api/agents/hermes/auth", { method: "POST", headers: JSON_HEADERS, body: '{"force":true}' }],
    ["/api/agents/codex/setup", { method: "POST", headers: JSON_HEADERS, body: "{}" }],
    [
      "/api/settings",
      { method: "POST", headers: JSON_HEADERS, body: '{"hermes":{"enabled":true}}' },
    ],
    ["/api/restart", { method: "POST", headers: JSON_HEADERS, body: "{}" }],
  ]);
});

void test("a 400 with a JSON body passes the body through", async () => {
  const f = fakeFetch(reply({ error: "unknown agent: x" }, 400));
  const r = makeAgentRequests({ fetch: f.fetch });
  assert.deepEqual(await r.check("x", {}), { ok: true, data: { error: "unknown agent: x" } });
  assert.deepEqual(await r.save({}), { ok: true, data: { error: "unknown agent: x" } });
});

void test("a rejected fetch resolves to { ok: false }", async () => {
  const f = fakeFetch(() => Promise.reject(new Error("down")));
  const r = makeAgentRequests({ fetch: f.fetch });
  assert.deepEqual(await r.restart(), { ok: false });
  assert.deepEqual(await r.setup("codex"), { ok: false });
  assert.equal(f.calls.length, 2);
});

void test("a non-JSON answer resolves to { ok: false } without reading the body", async () => {
  let read = false;
  const f = fakeFetch(() =>
    Promise.resolve({
      status: 404,
      headers: { get: () => "text/plain" },
      json: () => {
        read = true;
        return Promise.resolve({});
      },
    }),
  );
  const r = makeAgentRequests({ fetch: f.fetch });
  assert.deepEqual(await r.auth("hermes", false), { ok: false });
  assert.equal(read, false);
});
