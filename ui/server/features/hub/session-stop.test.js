// stopRowSession with a fake probe and a fake fetch: what is sent, and each answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stopRowSession } from "./session-stop.js";

/** @type {import("./rows.js").HubRow} */
const ROW = {
  id: "a".repeat(16),
  install: "/tmp/install-a",
  name: "install-a",
  project: "/tmp/project-a",
  port: 3001,
  domain: null,
};
const ON = async () => ({ state: /** @type {const} */ ("on") });

/** A fake fetch that records its calls and answers `status`, or throws `error`.
 * @param {number} status @param {Error} [error] */
function fakeFetch(status, error) {
  /** @type {{ url: string, init: RequestInit | undefined }[]} */
  const calls = [];
  const fetchImpl = /** @type {typeof fetch} */ (
    /** @type {unknown} */ (
      async (/** @type {string} */ url, /** @type {RequestInit | undefined} */ init) => {
        calls.push({ url, init });
        if (error) throw error;
        return { status };
      }
    )
  );
  return { calls, fetchImpl };
}

test("an on row gets one POST to its own port with no Origin, no redirects and a signal", async () => {
  const { calls, fetchImpl } = fakeFetch(200);
  const result = await stopRowSession(ROW, "s1", { probe: ON, fetchImpl });
  assert.deepEqual(result, { ok: true, code: 200 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, "http://127.0.0.1:3001/api/sessions/s1/stop");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(calls[0]?.init?.redirect, "error");
  assert.ok(calls[0]?.init?.signal instanceof AbortSignal);
  assert.equal(calls[0]?.init?.headers, undefined, "no headers, so no Origin");
});

test("a key that fails isSessionKey (.., / ? # space) answers 404 ended with no probe and no request", async () => {
  for (const key of ["..", "a/b?c#d e"]) {
    const { calls, fetchImpl } = fakeFetch(200);
    let probed = false;
    const probe = async () => ((probed = true), { state: /** @type {const} */ ("on") });
    const result = await stopRowSession(ROW, key, { probe, fetchImpl });
    assert.deepEqual(result, { ok: false, code: 404, reason: "That session has already ended." });
    assert.deepEqual([probed, calls.length], [false, 0]);
  }
});

for (const state of /** @type {const} */ (["off", "held", "unknown", "unbound"])) {
  test(`a row the probe finds ${state} answers 409 with a reason and sends nothing`, async () => {
    const { calls, fetchImpl } = fakeFetch(200);
    const result = await stopRowSession(ROW, "s1", {
      probe: async () => ({ state }),
      fetchImpl,
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 409);
    assert.match(result.reason ?? "", /Start the project first/);
    assert.equal(calls.length, 0);
  });
}

test("the probe sees the row it was given", async () => {
  const { fetchImpl } = fakeFetch(200);
  /** @type {unknown[]} */
  const seen = [];
  await stopRowSession(ROW, "s1", {
    probe: async (row) => {
      seen.push(row);
      return { state: "on" };
    },
    fetchImpl,
  });
  assert.deepEqual(seen, [ROW]);
});

test("a project 404 answers 404, that session has already ended", async () => {
  const { fetchImpl } = fakeFetch(404);
  const result = await stopRowSession(ROW, "s1", { probe: ON, fetchImpl });
  assert.deepEqual(result, { ok: false, code: 404, reason: "That session has already ended." });
});

test("a project 500 answers 502 and names the status", async () => {
  const { fetchImpl } = fakeFetch(500);
  const result = await stopRowSession(ROW, "s1", { probe: ON, fetchImpl });
  assert.equal(result.ok, false);
  assert.equal(result.code, 502);
  assert.match(result.reason ?? "", /answered 500/);
});

for (const name of ["TypeError", "TimeoutError", "AbortError"]) {
  test(`a fetch that throws ${name} (unreachable, timeout, redirect) answers 502 with a reason`, async () => {
    const error = new Error("boom");
    error.name = name;
    const { fetchImpl } = fakeFetch(200, error);
    const result = await stopRowSession(ROW, "s1", { probe: ON, fetchImpl });
    assert.equal(result.ok, false);
    assert.equal(result.code, 502);
    assert.match(result.reason ?? "", /did not answer in time/);
  });
}
