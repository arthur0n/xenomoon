// makeProjectInfo: one GET /api/state, the dir kept only from an ok answer with a non-empty
// string, failures leave "" without rejecting, and a later load after a failure tries again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeProjectInfo, selectFolders, selectNeedsSetup, selectProject } from "./project-info.js";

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

void test("the whole answer is stored; useProject's selector returns that stored object", async () => {
  const body = { dir: "/p", name: "proj", found: true };
  const info = makeProjectInfo({ fetch: fakeFetch([answer(body)]).fetch });
  assert.equal(selectProject(info.api.getState()), null);
  await info.load();
  assert.deepEqual(info.api.getState().project, body);
  assert.equal(selectProject(info.api.getState()), selectProject(info.api.getState()));
  assert.equal(selectProject(info.api.getState()), info.api.getState().project);
});

void test("reload fetches again after a load and replaces; a failed or bad reload keeps the last state", async () => {
  const f = fakeFetch([
    answer({ dir: "/p", name: "a" }),
    answer({ dir: "/p", name: "b" }),
    () => Promise.reject(new Error("down")),
    answer({ dir: 7, name: "c" }),
    answer("not an object"),
  ]);
  const info = makeProjectInfo({ fetch: f.fetch });
  await info.load();
  await info.reload();
  assert.equal(f.calls.length, 2);
  const good = info.api.getState();
  assert.equal(good.project?.name, "b");
  for (let i = 0; i < 3; i += 1) await info.reload();
  assert.equal(f.calls.length, 5);
  assert.equal(info.api.getState(), good);
});

void test("a reload with equal content stores a new project object and notifies (TokensPane reloads on it)", async () => {
  const fresh = () => answer({ dir: "/p", name: "a" })(); // a new parsed object per answer, as JSON is
  const info = makeProjectInfo({ fetch: fakeFetch([fresh, fresh]).fetch });
  await info.load();
  const first = selectProject(info.api.getState());
  let notified = 0;
  info.api.subscribe(() => (notified += 1));
  await info.reload();
  const second = selectProject(info.api.getState());
  assert.deepEqual(second, first);
  assert.notEqual(second, first);
  assert.equal(notified, 1);
});

void test("reloads during a running fetch queue exactly one more fetch", async () => {
  /** @type {(() => void)[]} */
  const release = [];
  let n = 0;
  const info = makeProjectInfo({
    fetch: () => {
      n += 1;
      const body = { dir: `/p${n}` };
      return new Promise((resolve) => {
        release.push(() => {
          resolve({ ok: true, json: () => Promise.resolve(body) });
        });
      });
    },
  });
  const first = info.reload();
  const second = info.reload();
  const third = info.reload();
  assert.equal(second, third);
  assert.equal(n, 1);
  release[0]?.();
  await first;
  await Promise.resolve();
  assert.equal(n, 2);
  release[1]?.();
  await second;
  assert.equal(n, 2);
  assert.equal(info.getDir(), "/p2");
});

void test("the install folder is kept next to the project folder as the shortenPath folders", async () => {
  const info = makeProjectInfo({
    fetch: fakeFetch([answer({ dir: "/p", installDir: "/opt/xm" })]).fetch,
  });
  assert.deepEqual(info.getFolders(), {});
  await info.load();
  assert.deepEqual(info.getFolders(), { project: "/p", install: "/opt/xm" });
  assert.equal(info.getFolders(), selectFolders(info.api.getState()));
});

void test("a reload with the same folders keeps the same folders object; a changed folder replaces it", async () => {
  const f = fakeFetch([
    answer({ dir: "/p", installDir: "/opt/xm", name: "a" }),
    answer({ dir: "/p", installDir: "/opt/xm", name: "b" }),
    answer({ dir: "/p", installDir: "/opt/other" }),
  ]);
  const info = makeProjectInfo({ fetch: f.fetch });
  await info.load();
  const first = info.getFolders();
  await info.reload();
  assert.equal(info.api.getState().project?.name, "b");
  assert.equal(info.getFolders(), first);
  await info.reload();
  assert.notEqual(info.getFolders(), first);
  assert.deepEqual(info.getFolders(), { project: "/p", install: "/opt/other" });
});

void test("needsSetup is kept from /api/state; setupStarted clears it until the next answer", async () => {
  const f = fakeFetch([
    answer({ dir: "/p", needsSetup: true }),
    answer({ dir: "/p", needsSetup: true }),
  ]);
  const info = makeProjectInfo({ fetch: f.fetch });
  const needs = () => selectNeedsSetup(info.api.getState());
  assert.equal(needs(), false, "nothing before an answer");
  info.setupStarted();
  assert.equal(info.api.getState().project, null, "no answer yet: nothing to clear");
  await info.load();
  assert.equal(needs(), true);
  info.setupStarted();
  assert.equal(needs(), false);
  assert.equal(info.getDir(), "/p", "the rest of the answer stays");
  await info.reload();
  assert.equal(needs(), true, "the next answer is kept as served");
});

/** A fetch whose answers are released by hand, in any order; `release[i](body)` answers request i. */
function heldFetch() {
  /** @type {((body: unknown) => void)[]} */
  const release = [];
  /** @param {string} _url */
  const fetch = (_url) =>
    new Promise((resolve) => {
      release.push((body) => {
        resolve({ ok: true, json: () => Promise.resolve(body) });
      });
    });
  return { fetch, release };
}

void test("an answer to a request sent before setupStarted does not bring needsSetup back", async () => {
  const h = heldFetch();
  const info = makeProjectInfo({ fetch: h.fetch });
  const needs = () => selectNeedsSetup(info.api.getState());
  const pending = info.load();
  info.setupStarted(); // before the very first answer
  h.release[0]?.({ dir: "/p", needsSetup: true, name: "late" });
  await pending;
  assert.equal(needs(), false, "a late answer sent before the start is not taken as needsSetup");
  assert.equal(info.api.getState().project?.name, "late", "the rest of the late answer is kept");
  const after = info.reload();
  h.release[1]?.({ dir: "/p", needsSetup: true });
  await after;
  assert.equal(needs(), true, "an answer to a request sent after the start is kept as served");
});

void test("a reload sent before setupStarted and answered after it keeps needsSetup false", async () => {
  const h = heldFetch();
  const info = makeProjectInfo({ fetch: h.fetch });
  const needs = () => selectNeedsSetup(info.api.getState());
  const first = info.load();
  h.release[0]?.({ dir: "/p", needsSetup: true });
  await first;
  assert.equal(needs(), true);
  const stale = info.reload();
  info.setupStarted();
  assert.equal(needs(), false);
  h.release[1]?.({ dir: "/p", needsSetup: true });
  await stale;
  assert.equal(needs(), false);
});
