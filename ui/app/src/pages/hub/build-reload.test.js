// The hub tab's reload decision (#192): once per new build, never without an id, never twice.
import assert from "node:assert/strict";
import { test } from "node:test";
import { nextBuild, withBuildReload } from "./build-reload.js";

/** @typedef {import("./hub-api.js").HubSnapshot} HubSnapshot */

void test("nextBuild: the first id is kept without a reload; the same id again does not reload", () => {
  assert.deepEqual(nextBuild(null, "b1"), { seen: "b1", reload: false });
  assert.deepEqual(nextBuild("b1", "b1"), { seen: "b1", reload: false });
});

void test("nextBuild: a different id reloads", () => {
  assert.deepEqual(nextBuild("b1", "b2"), { seen: "b1", reload: true });
});

void test("nextBuild: a view without an id never reloads and keeps what was seen", () => {
  assert.deepEqual(nextBuild(null, undefined), { seen: null, reload: false });
  assert.deepEqual(nextBuild("b1", undefined), { seen: "b1", reload: false });
});

/** A fake hub client whose stream the test drives. */
function fakeApi() {
  /** @type {((s: HubSnapshot) => void) | null} */
  let emit = null;
  const api = {
    subscribe: (/** @type {(s: HubSnapshot) => void} */ l) => {
      emit = l;
      return () => {};
    },
  };
  /** @param {string} [buildId] */
  const send = (buildId) => {
    /** @type {HubSnapshot} */
    const s = { rows: [], errors: [], connection: "live", ...(buildId ? { buildId } : {}) };
    emit?.(s);
  };
  return { api, send };
}

void test("withBuildReload reloads once on a new build, and the page still hears every view", () => {
  const { api, send } = fakeApi();
  let reloads = 0;
  /** @type {(string | undefined)[]} */
  const heard = [];
  withBuildReload(api, () => {
    reloads += 1;
  }).subscribe((s) => heard.push(s.buildId));
  send(undefined);
  send("b1");
  send("b1");
  assert.equal(reloads, 0);
  send("b2");
  send("b3");
  assert.equal(reloads, 1);
  assert.deepEqual(heard, [undefined, "b1", "b1", "b2", "b3"]);
});
