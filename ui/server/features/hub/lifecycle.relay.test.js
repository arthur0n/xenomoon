// Go idle and continue relayed by the lifecycle (#168): fake project servers (an injected fetch) and
// a fake snapshot; no port is opened.
import assert from "node:assert/strict";
import { test } from "node:test";
import { makeLifecycle } from "./lifecycle.js";

/** @typedef {import("./rows.js").HubRow} HubRow */
/** @typedef {import("./status.js").HubRowStatus} HubRowStatus */

/** @param {Partial<HubRow>} over @returns {HubRow} */
const row = (over = {}) => ({
  id: "r1",
  install: "/tmp/install-a",
  name: "install-a",
  project: "/tmp/project-a",
  port: 4100,
  domain: null,
  ...over,
});

/** A snapshot giving each row the state in `states()` (read on every call), "off" otherwise; an on
 * row's status names its project. Counts its calls.
 * @param {() => Record<string, string>} states */
function fakeSnapshot(states) {
  const seen = { calls: 0 };
  /** @param {HubRow[]} rows */
  const snapshot = async (rows) => {
    seen.calls += 1;
    const now = states();
    return {
      rows: rows.map(
        (r) =>
          /** @type {HubRowStatus} */ ({
            ...r,
            state: now[r.id] ?? "off",
            ...(now[r.id] === "on" ? { status: { path: r.project } } : {}),
            ...(now[r.id] === "held" ? { status: { path: "/tmp/another-project" } } : {}),
          }),
      ),
    };
  };
  return { snapshot, seen };
}

/** A fetch that answers `code` with `body` and records each call.
 * @param {number} code @param {unknown} [body] */
function fakeFetch(code, body = { paused: true, running: 2 }) {
  /** @type {{ url: string, body: unknown }[]} */
  const calls = [];
  const fetchImpl = /** @type {typeof fetch} */ (
    /** @type {unknown} */ (
      async (/** @type {string} */ url, /** @type {{ body: string }} */ init) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return new Response(JSON.stringify(body), { status: code });
      }
    )
  );
  return { fetchImpl, calls };
}

void test("one row's go idle posts its project to /api/pause and returns paused and running", async () => {
  const { fetchImpl, calls } = fakeFetch(200);
  const { snapshot } = fakeSnapshot(() => ({ r1: "on" }));
  const res = await makeLifecycle({ snapshot, fetchImpl }).relay("idle", row(), [row()]);
  assert.deepEqual(res, { ok: true, row: "r1", paused: true, running: 2 });
  assert.deepEqual(calls, [
    { url: "http://127.0.0.1:4100/api/pause", body: { project: "/tmp/project-a" } },
  ]);
});

void test("continue posts to /api/continue", async () => {
  const { fetchImpl, calls } = fakeFetch(200, { paused: false, running: 0, note: "n" });
  const { snapshot } = fakeSnapshot(() => ({ r1: "on" }));
  const res = await makeLifecycle({ snapshot, fetchImpl }).relay("continue", row(), [row()]);
  assert.deepEqual(res, { ok: true, row: "r1", paused: false, running: 0 });
  assert.equal(calls[0]?.url, "http://127.0.0.1:4100/api/continue");
});

void test("a 409 from the server (another project on the port) is not ok", async () => {
  const { fetchImpl } = fakeFetch(409, { error: "not this project" });
  const { snapshot } = fakeSnapshot(() => ({ r1: "on" }));
  const res = await makeLifecycle({ snapshot, fetchImpl }).relay("idle", row(), [row()]);
  assert.equal(res.ok, false);
  assert.match(res.reason ?? "", /another project/);
});

void test("a 404 (a server of an older version) says go idle is not supported", async () => {
  const { fetchImpl } = fakeFetch(404, { error: "not found" });
  const { snapshot } = fakeSnapshot(() => ({ r1: "on" }));
  const res = await makeLifecycle({ snapshot, fetchImpl }).relay("idle", row(), [row()]);
  assert.deepEqual(res, { ok: false, row: "r1", reason: "go idle not supported (older version)" });
});

void test("a row that is off, or whose port another project holds, is not relayed and is not ok", async () => {
  const { fetchImpl, calls } = fakeFetch(200);
  for (const state of ["off", "held"]) {
    const { snapshot } = fakeSnapshot(() => ({ r1: state }));
    const res = await makeLifecycle({ snapshot, fetchImpl }).relay("idle", row(), [row()]);
    assert.deepEqual(res, { ok: false, row: "r1", reason: `not on (${state})` });
  }
  assert.equal(calls.length, 0);
});

void test("all rows: aliases on one port get one call and each its result; off rows are skipped", async () => {
  const a = row({ id: "a", name: "alpha" });
  const alias = row({ id: "b", name: "alpha-link", project: "/tmp/link-a" });
  const off = row({ id: "c", name: "gamma", port: 4200 });
  const { fetchImpl, calls } = fakeFetch(200);
  const held = row({ id: "d", name: "delta", port: 4300 });
  const { snapshot } = fakeSnapshot(() => ({ a: "on", b: "on", d: "held" }));
  const load = () => ({ rows: [a, alias, off, held] });
  const res = await makeLifecycle({ snapshot, fetchImpl, load }).relayAll("idle");
  assert.equal(calls.length, 1);
  assert.deepEqual(res.results, [
    { row: "a", name: "alpha", ok: true, paused: true, running: 2 },
    { row: "b", name: "alpha-link", ok: true, paused: true, running: 2 },
  ]);
});

void test("all rows: a row read error or a failed snapshot is an error, never an empty success", async () => {
  const { fetchImpl } = fakeFetch(200);
  const { snapshot } = fakeSnapshot(() => ({}));
  const broken = () => ({ rows: [], errors: [{ file: "/i/.xenomoon.json", reason: "bad json" }] });
  await assert.rejects(
    makeLifecycle({ snapshot, fetchImpl, load: broken }).relayAll("idle"),
    /could not read every project/,
  );
  const failing = async () => {
    throw new Error("probe failed");
  };
  const load = () => ({ rows: [row()] });
  await assert.rejects(
    makeLifecycle({ snapshot: failing, fetchImpl, load }).relayAll("continue"),
    /probe failed/,
  );
});

void test("all rows: each call takes a fresh snapshot, so a just-restarted row is seen", async () => {
  /** @type {Record<string, string>} */
  let states = {};
  const { fetchImpl, calls } = fakeFetch(200);
  const { snapshot, seen } = fakeSnapshot(() => states);
  const life = makeLifecycle({ snapshot, fetchImpl, load: () => ({ rows: [row()] }) });
  assert.deepEqual((await life.relayAll("continue")).results, []);
  states = { r1: "on" };
  const second = await life.relayAll("continue");
  assert.equal(second.results.length, 1);
  assert.equal(seen.calls, 2);
  assert.equal(calls.length, 1);
});
