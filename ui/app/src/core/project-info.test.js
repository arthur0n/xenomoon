// makeProjectInfo: one GET /api/state, the dir kept only from an ok answer with a non-empty
// string, failures leave "" without rejecting, and a later load after a failure tries again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeProjectInfo } from "./project-info.js";

/** A fake fetch that records its calls and answers from `answers` in order (last one repeats).
 * @param {(() => Promise<{ ok: boolean, json: () => Promise<unknown> }>)[]} answers */
function fakeFetch(answers) {
  /** @type {string[]} */
  const calls = [];
  /** @param {string} url */
  const fetch = (url) => {
    calls.push(url);
    const next = answers[Math.min(calls.length - 1, answers.length - 1)];
    if (!next) throw new Error("fakeFetch: no answers");
    return next();
  };
  return { fetch, calls };
}

/** @param {unknown} body @param {boolean} [ok] */
const answer =
  (body, ok = true) =>
  () =>
    Promise.resolve({ ok, json: () => Promise.resolve(body) });

void test("an ok answer with a dir stores it, from GET /api/state", async () => {
  const f = fakeFetch([answer({ dir: "/p/proj", name: "proj" })]);
  const info = makeProjectInfo({ fetch: f.fetch });
  assert.equal(info.getDir(), "");
  assert.deepEqual(f.calls, []);
  await info.load();
  assert.equal(info.getDir(), "/p/proj");
  assert.deepEqual(f.calls, ["/api/state"]);
});

void test("two loads, while running and after success, fetch once", async () => {
  const f = fakeFetch([answer({ dir: "/p" })]);
  const info = makeProjectInfo({ fetch: f.fetch });
  await Promise.all([info.load(), info.load()]);
  await info.load();
  assert.equal(f.calls.length, 1);
});

void test("a rejected fetch, a non-ok answer and a missing dir leave '' and resolve", async () => {
  for (const a of [
    () => Promise.reject(new Error("down")),
    answer({ dir: "/p" }, false),
    answer({ name: "x" }),
    answer({ dir: "" }),
    answer({ dir: 42 }),
    answer(null),
  ]) {
    const info = makeProjectInfo({ fetch: fakeFetch([a]).fetch });
    await info.load();
    assert.equal(info.getDir(), "");
  }
});

void test("a load after a failure fetches again", async () => {
  const f = fakeFetch([answer({}, false), answer({ dir: "/p" })]);
  const info = makeProjectInfo({ fetch: f.fetch });
  await info.load();
  assert.equal(info.getDir(), "");
  await info.load();
  assert.equal(info.getDir(), "/p");
  assert.equal(f.calls.length, 2);
});

void test("subscribers are notified once on success, never on failure", async () => {
  const f = fakeFetch([answer({}, false), answer({ dir: "/p" })]);
  const info = makeProjectInfo({ fetch: f.fetch });
  let n = 0;
  info.api.subscribe(() => {
    n += 1;
  });
  await info.load();
  assert.equal(n, 0);
  await info.load();
  await info.load();
  assert.equal(n, 1);
});
