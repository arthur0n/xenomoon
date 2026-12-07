// panel-widths.js with a recording fake storage and a recorded drag environment.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SEAMS,
  WIDTHS_KEY,
  makeDrag,
  persistWidths,
  readWidths,
  restoreWidths,
  widthFromPointer,
  widthsFromStyle,
} from "./panel-widths.js";

/** @param {string | null} stored */
function fakeStorage(stored = null) {
  /** @type {[string, string][]} */
  const writes = [];
  return {
    writes,
    getItem: (/** @type {string} */ k) => (k === WIDTHS_KEY ? stored : null),
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => {
      writes.push([k, v]);
    },
  };
}
const throwing = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
};

void test("readWidths: valid values kept, out-of-range values clamped into the limits", () => {
  assert.deepEqual(readWidths(fakeStorage('{"sidebar":300,"activity":400}')), {
    sidebar: 300,
    activity: 400,
  });
  assert.deepEqual(readWidths(fakeStorage('{"sidebar":50,"activity":9000}')), {
    sidebar: 180,
    activity: 560,
  });
});

void test("readWidths: invalid JSON, throwing storage, missing key, bad values give no width", () => {
  assert.deepEqual(readWidths(fakeStorage("{oops")), {});
  assert.deepEqual(readWidths(throwing), {});
  assert.deepEqual(readWidths(fakeStorage(null)), {});
  assert.deepEqual(readWidths(fakeStorage("null")), {});
  assert.deepEqual(readWidths(fakeStorage('{"sidebar":"300","activity":0}')), {});
  assert.deepEqual(readWidths(fakeStorage('{"sidebar":-5,"activity":null}')), {});
});

void test("restoreWidths sets only the stored panels' variables", () => {
  /** @type {[string, number][]} */
  const set = [];
  restoreWidths(fakeStorage('{"activity":300}'), (v, px) => set.push([v, px]));
  assert.deepEqual(set, [["--activity-w", 300]]);
});

void test("widthFromPointer: left seam uses clientX, right seam innerWidth - clientX, both clamped", () => {
  assert.equal(widthFromPointer(SEAMS.sidebar, 300, 1600), 300);
  assert.equal(widthFromPointer(SEAMS.sidebar, 10, 1600), 180);
  assert.equal(widthFromPointer(SEAMS.sidebar, 1000, 1600), 420);
  assert.equal(widthFromPointer(SEAMS.activity, 1200, 1600), 400);
  assert.equal(widthFromPointer(SEAMS.activity, 1590, 1600), 260);
  assert.equal(widthFromPointer(SEAMS.activity, 100, 1600), 560);
});

void test("persistWidths writes the old JSON shape and swallows a throwing storage", () => {
  const s = fakeStorage();
  persistWidths(s, { sidebar: 200, activity: 300 });
  assert.deepEqual(s.writes, [[WIDTHS_KEY, '{"sidebar":200,"activity":300}']]);
  assert.doesNotThrow(() => {
    persistWidths(throwing, { sidebar: 200, activity: 300 });
  });
});

void test("widthsFromStyle parses the variables and falls back to the old defaults", () => {
  const vars = /** @type {Record<string, string>} */ ({
    "--sidebar-w": " 210px",
    "--activity-w": "",
  });
  assert.deepEqual(
    widthsFromStyle((v) => vars[v] ?? ""),
    { sidebar: 210, activity: 356 },
  );
});

function dragEnv() {
  const log = /** @type {string[]} */ ([]);
  const storage = fakeStorage();
  const drag = makeDrag({
    seam: SEAMS.activity,
    setVar: (px) => log.push(`var ${px}`),
    getWidths: () => ({ sidebar: 252, activity: 300 }),
    storage,
    bodyClass: { add: () => log.push("add"), remove: () => log.push("remove") },
    innerWidth: () => 1600,
  });
  return { log, storage, drag };
}

void test("drag: start adds the class, move sets the clamped variable", () => {
  const { log, drag } = dragEnv();
  drag.start();
  drag.move(1300);
  drag.move(1590);
  assert.deepEqual(log, ["add", "var 300", "var 260"]);
});

void test("drag: finish removes the class and persists once; a second finish and a later move do nothing", () => {
  const { log, storage, drag } = dragEnv();
  drag.start();
  drag.finish();
  drag.finish();
  drag.move(1300);
  assert.deepEqual(log, ["add", "remove"]);
  assert.deepEqual(storage.writes, [[WIDTHS_KEY, '{"sidebar":252,"activity":300}']]);
});

void test("drag: move before start and finish without start do nothing", () => {
  const { log, storage, drag } = dragEnv();
  drag.move(1300);
  drag.finish();
  assert.deepEqual(log, []);
  assert.deepEqual(storage.writes, []);
});
