// makeSessions: the resumed session filtered out, at most 12 in the server's order, a failure
// keeps the list, and remove(id) DELETEs the encoded path then refreshes (POST /api/session-names,
// then GET) even when it failed; while a row is naming the list is read every 2 s, at most 90 s (#313).
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeSessions, MAX_SESSIONS } from "./sessions-data.js";

/** @param {number} n */
const rows = (n) =>
  Array.from({ length: n }, (_, i) => ({ id: `s${i}`, title: `t${i}`, when: "w" }));

/** A fake fetch recording `METHOD url`; answers in order (last one repeats).
 * @param {(() => Promise<{ ok: boolean, json: () => Promise<unknown> }>)[]} answers */
function fakeFetch(answers) {
  /** @type {string[]} */
  const calls = [];
  /** @param {string} url @param {{ method: string }} [init] */
  const fetch = (url, init) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    const next = answers[Math.min(calls.length - 1, answers.length - 1)];
    if (!next) throw new Error("fakeFetch: no answers");
    return next();
  };
  return { fetch, calls };
}

/** @param {unknown} body @param {boolean} [ok] @param {number} [status] */
const answer =
  (body, ok = true, status = ok ? 200 : 500) =>
  () =>
    Promise.resolve({ ok, status, json: () => Promise.resolve(body) });

void test("load drops the resumed session, keeps the server's order and caps at 12", async () => {
  const f = fakeFetch([answer(rows(20))]);
  const s = makeSessions({ fetch: f.fetch, resumeId: () => "s1" });
  await s.load();
  const ids = s.api.getState().list.map((r) => r.id);
  assert.equal(ids.length, MAX_SESSIONS);
  assert.deepEqual(ids, [
    "s0",
    "s2",
    "s3",
    "s4",
    "s5",
    "s6",
    "s7",
    "s8",
    "s9",
    "s10",
    "s11",
    "s12",
  ]);
  assert.deepEqual(f.calls, ["GET /api/sessions"]);
});

void test("a rejected, non-ok or non-list answer keeps the previous list and resolves", async () => {
  const f = fakeFetch([
    answer(rows(2)),
    () => Promise.reject(new Error("down")),
    answer(rows(5), false),
    answer({ nope: 1 }),
  ]);
  const s = makeSessions({ fetch: f.fetch });
  await s.load();
  const kept = s.api.getState().list;
  for (let i = 0; i < 3; i += 1) await s.load();
  assert.equal(f.calls.length, 4);
  assert.equal(s.api.getState().list, kept);
});

void test("remove sends DELETE to the encoded path, asks for names again (#313), then loads", async () => {
  const f = fakeFetch([answer({ deleted: true }), answer(rows(1))]);
  const s = makeSessions({ fetch: f.fetch });
  await s.remove("a b/c?");
  assert.deepEqual(f.calls, [
    "DELETE /api/sessions/a%20b%2Fc%3F",
    "POST /api/session-names",
    "GET /api/sessions",
  ]);
  assert.equal(s.api.getState().list.length, 1);
});

void test("refresh asks the server to name the sessions, then loads, also when the POST fails", async () => {
  const f = fakeFetch([() => Promise.reject(new Error("down")), answer(rows(2))]);
  const s = makeSessions({ fetch: f.fetch });
  await s.refresh();
  assert.deepEqual(f.calls, ["POST /api/session-names", "GET /api/sessions"]);
  assert.equal(s.api.getState().list.length, 2);
});

/** A fake timer the test fires, and a clock it moves. */
function fakeClock() {
  /** @type {Array<{ fn: () => void, ms: number }>} */
  const timers = [];
  const clock = { t: 0 };
  return {
    timers,
    clock,
    later: (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
      timers.push({ fn, ms });
    },
    now: () => clock.t,
  };
}

void test("while a row is naming the list is read every 2 s, for at most 90 s", async () => {
  const naming = [{ id: "A", title: "", when: "w", naming: true }];
  const f = fakeFetch([answer(naming)]);
  const c = fakeClock();
  const s = makeSessions({ fetch: f.fetch, later: c.later, now: c.now });
  await s.load();
  assert.deepEqual(c.timers.map((t) => t.ms), [2000]); // prettier-ignore
  await s.load(); // a load meanwhile (session_names) arms no second timer
  assert.equal(c.timers.length, 1);
  c.clock.t = 89_000;
  c.timers[0]?.fn();
  await tick();
  assert.equal(c.timers.length, 2, "still under 90 s: read again");
  c.clock.t = 90_000;
  c.timers[1]?.fn();
  await tick();
  assert.equal(c.timers.length, 2, "90 s passed: no more reads");
  assert.equal(f.calls.length, 4);
});

void test("a list with nothing naming is not read again", async () => {
  const f = fakeFetch([answer([{ id: "A", title: "Named", when: "w", naming: false }])]);
  const c = fakeClock();
  const s = makeSessions({ fetch: f.fetch, later: c.later, now: c.now });
  await s.load();
  assert.equal(c.timers.length, 0);
});

/** A fake fetch whose every call waits until the test settles it by index. */
function heldFetch() {
  /** @type {{ call: string, settle: (body: unknown) => void, fail: () => void }[]} */
  const held = [];
  /** @param {string} url @param {{ method: string }} [init] */
  const fetch = (url, init) =>
    /** @type {Promise<{ ok: boolean, json: () => Promise<unknown> }>} */ (
      new Promise((resolve, reject) => {
        held.push({
          call: `${init?.method ?? "GET"} ${url}`,
          settle: (body) => {
            resolve({ ok: true, json: () => Promise.resolve(body) });
          },
          fail: () => {
            reject(new Error("down"));
          },
        });
      })
    );
  return { fetch, held };
}

/** Lets pending promise callbacks run (no timers). */
const tick = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

void test("two overlapping loads finishing in reverse order: the older answer is dropped", async () => {
  const f = heldFetch();
  const s = makeSessions({ fetch: f.fetch });
  const older = s.load();
  const newer = s.load();
  f.held[1]?.settle(rows(1));
  await newer;
  f.held[0]?.settle(rows(4));
  await older;
  assert.deepEqual(
    s.api.getState().list.map((r) => r.id),
    ["s0"],
  );
});

void test("a slow load after deleting A does not bring back B deleted later", async () => {
  const f = heldFetch();
  const s = makeSessions({ fetch: f.fetch });
  const ab = [rows(2)[0], { id: "B", title: "b", when: "w" }];
  const delA = s.remove("A");
  f.held[0]?.settle({ deleted: true }); // DELETE A
  await tick();
  f.held[1]?.settle({ started: 0 }); // POST names
  await tick(); // GET #1 (still holds B) is now pending
  const delB = s.remove("B");
  f.held[3]?.settle({ deleted: true }); // DELETE B
  await tick();
  f.held[4]?.settle({ started: 0 }); // POST names
  await tick();
  f.held[5]?.settle([ab[0]]); // GET #2, without B, finishes first
  await delB;
  f.held[2]?.settle(ab); // the slow GET #1 arrives last
  await delA;
  assert.deepEqual(
    f.held.map((h) => h.call),
    [
      "DELETE /api/sessions/A",
      "POST /api/session-names",
      "GET /api/sessions",
      "DELETE /api/sessions/B",
      "POST /api/session-names",
      "GET /api/sessions",
    ],
  );
  assert.deepEqual(
    s.api.getState().list.map((r) => r.id),
    ["s0"],
  );
});

void test("an older load that lands while the naming POST waits does not bring a deleted row back", async () => {
  const f = heldFetch();
  const s = makeSessions({ fetch: f.fetch });
  const first = s.load();
  f.held[0]?.settle([A, B]);
  await first;
  const older = s.load(); // GET started before the delete
  const del = s.remove("A");
  f.held[2]?.settle({ deleted: true }); // DELETE A
  await tick(); // the naming POST now waits
  f.held[1]?.settle([A, B]); // the older GET lands
  await older;
  assert.deepEqual(
    s.api.getState().list.map((r) => r.id),
    ["B"],
  );
  f.held[3]?.settle({ started: 0 });
  await tick();
  f.held[4]?.settle([B]);
  await del;
});

const A = { id: "A", title: "a", when: "w" };
const B = { id: "B", title: "b", when: "w" };

void test("two deletes, the first refresh superseded and the newest failing: both rows are gone", async () => {
  const f = heldFetch();
  const s = makeSessions({ fetch: f.fetch });
  const first = s.load();
  f.held[0]?.settle([A, B]);
  await first;
  const delA = s.remove("A");
  f.held[1]?.settle({ deleted: true }); // DELETE A
  await tick();
  f.held[2]?.settle({ started: 0 }); // POST names
  await tick(); // GET1 pending
  const delB = s.remove("B");
  f.held[4]?.settle({ deleted: true }); // DELETE B
  await tick();
  f.held[5]?.settle({ started: 0 }); // POST names
  await tick(); // GET2 pending
  f.held[3]?.settle([B]); // GET1 answers, superseded by GET2
  await delA;
  f.held[6]?.fail(); // GET2 fails
  await delB;
  assert.deepEqual(
    f.held.map((h) => h.call),
    [
      "GET /api/sessions",
      "DELETE /api/sessions/A",
      "POST /api/session-names",
      "GET /api/sessions",
      "DELETE /api/sessions/B",
      "POST /api/session-names",
      "GET /api/sessions",
    ],
  );
  assert.deepEqual(s.api.getState().list, []);
});

void test("a 404 delete (already gone) removes the row at once, even when the refresh fails", async () => {
  const f = fakeFetch([
    answer([A, B]),
    answer({ deleted: false }, false, 404),
    () => Promise.reject(new Error("down")),
  ]);
  const s = makeSessions({ fetch: f.fetch });
  await s.load();
  await s.remove("A");
  assert.deepEqual(f.calls, [
    "GET /api/sessions",
    "DELETE /api/sessions/A",
    "POST /api/session-names",
    "GET /api/sessions",
  ]);
  assert.deepEqual(
    s.api.getState().list.map((r) => r.id),
    ["B"],
  );
});

void test("a rejected or 5xx delete leaves the row listed and still loads", async () => {
  const f = fakeFetch([
    answer([A, B]),
    () => Promise.reject(new Error("down")),
    () => Promise.reject(new Error("down")),
    answer({ error: "boom" }, false, 500),
    () => Promise.reject(new Error("down")),
  ]);
  const s = makeSessions({ fetch: f.fetch });
  await s.load();
  await s.remove("A"); // rejected delete, failed refresh: A stays
  await s.remove("A"); // 500 delete, failed refresh: A stays
  assert.deepEqual(
    s.api.getState().list.map((r) => r.id),
    ["A", "B"],
  );
  assert.deepEqual(f.calls, [
    "GET /api/sessions",
    "DELETE /api/sessions/A",
    "POST /api/session-names",
    "GET /api/sessions",
    "DELETE /api/sessions/A",
    "POST /api/session-names",
    "GET /api/sessions",
  ]);
});
