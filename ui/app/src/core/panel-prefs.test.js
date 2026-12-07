// panel-prefs.js on a fake storage and plain widths: the old page's panel rules (resize.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PANELS,
  panelButton,
  persistPanels,
  readPanelPref,
  scrimShown,
  scrimTap,
  startState,
  togglePanel,
  writePanelPref,
} from "./panel-prefs.js";

/** @param {Record<string, string>} [init] */
function fakeStorage(init = {}) {
  /** @type {Map<string, string>} */
  const map = new Map(Object.entries(init));
  return {
    map,
    /** @param {string} k */
    getItem: (k) => map.get(k) ?? null,
    /** @param {string} k @param {string} v */
    setItem: (k, v) => void map.set(k, v),
  };
}
const throwing = {
  getItem: () => {
    throw new Error("denied");
  },
  setItem: () => {
    throw new Error("denied");
  },
};
const SB = "xenomoon-sidebar-collapsed";
const AC = "xenomoon-activity-collapsed";

void test("panels: the old page's keys, classes, ids, glyphs, titles, and the 1/0 stored format", () => {
  assert.deepEqual(
    Object.values(PANELS).map((p) => [p.key, p.bodyClass, p.btnId, p.glyphIn, p.glyphOut]),
    [
      [SB, "sidebar-collapsed", "sidebar-toggle", "»", "«"],
      [AC, "hide-activity", "activity-toggle", "«", "»"],
    ],
  );
  assert.deepEqual(panelButton("sidebar", true), {
    glyph: "»",
    title: "Show the side panel",
    ariaExpanded: "false",
  });
  assert.deepEqual(panelButton("activity", false), {
    glyph: "»",
    title: "Hide the activity panel",
    ariaExpanded: "true",
  });
  const s = fakeStorage();
  writePanelPref(s, "sidebar", true);
  writePanelPref(s, "activity", false);
  assert.deepEqual(Object.fromEntries(s.map), { [SB]: "1", [AC]: "0" });
  assert.equal(readPanelPref(s, "sidebar"), true);
  assert.equal(readPanelPref(s, "activity"), false);
  assert.equal(readPanelPref(fakeStorage(), "sidebar"), undefined);
});

void test("startState: a stored choice wins over the default", () => {
  const s = fakeStorage({ [SB]: "0", [AC]: "1" });
  assert.deepEqual(startState(s, { portrait: true, width: 2000 }), {
    sidebar: false,
    activity: true,
  });
});

void test("storage that throws: reads as absent (defaults apply) and a write does not throw", () => {
  assert.equal(readPanelPref(throwing, "sidebar"), undefined);
  assert.deepEqual(startState(throwing, { portrait: false, width: 1500 }), {
    sidebar: false,
    activity: false,
  });
  assert.doesNotThrow(() => {
    writePanelPref(throwing, "activity", true);
  });
});

void test("startState default, side panel: collapsed at 1079 or portrait, open at 1080 landscape", () => {
  const s = fakeStorage();
  assert.equal(startState(s, { portrait: false, width: 1079 }).sidebar, true);
  assert.equal(startState(s, { portrait: false, width: 1080 }).sidebar, false);
  assert.equal(startState(s, { portrait: true, width: 1080 }).sidebar, true);
});

void test("startState default, activity panel: collapsed at 720, open at 721", () => {
  const s = fakeStorage();
  assert.equal(startState(s, { portrait: false, width: 720 }).activity, true);
  assert.equal(startState(s, { portrait: false, width: 721 }).activity, false);
});

void test("startState small screen, both stored open: the side panel wins, activity starts collapsed", () => {
  const s = fakeStorage({ [SB]: "0", [AC]: "0" });
  assert.deepEqual(startState(s, { portrait: true, width: 400 }), {
    sidebar: false,
    activity: true,
  });
});

void test("startState wide screen, both stored open: both start open", () => {
  const s = fakeStorage({ [SB]: "0", [AC]: "0" });
  assert.deepEqual(startState(s, { portrait: false, width: 1400 }), {
    sidebar: false,
    activity: false,
  });
});

void test("startState small-screen rule writes nothing: the stored desktop choice survives", () => {
  const s = fakeStorage({ [SB]: "0", [AC]: "0" });
  startState(s, { portrait: true, width: 400 });
  assert.deepEqual(Object.fromEntries(s.map), { [SB]: "0", [AC]: "0" });
});

void test("togglePanel small screen: opening one closes the other, both persisted", () => {
  const s = fakeStorage();
  const r = togglePanel({ sidebar: true, activity: false }, "sidebar", 720);
  assert.deepEqual(r, {
    state: { sidebar: false, activity: true },
    persist: ["sidebar", "activity"],
  });
  persistPanels(s, r.state, r.persist);
  assert.deepEqual(Object.fromEntries(s.map), { [SB]: "0", [AC]: "1" });
});

void test("togglePanel wide screen: opening one leaves the other open, only the pressed one persisted", () => {
  const r = togglePanel({ sidebar: false, activity: true }, "activity", 721);
  assert.deepEqual(r, { state: { sidebar: false, activity: false }, persist: ["activity"] });
});

void test("togglePanel small screen: closing a panel does not touch the other", () => {
  const r = togglePanel({ sidebar: false, activity: true }, "sidebar", 400);
  assert.deepEqual(r, { state: { sidebar: true, activity: true }, persist: ["sidebar"] });
});

void test("scrimShown: only at or under 720 and only while a panel is open", () => {
  assert.equal(scrimShown({ sidebar: false, activity: true }, 720), true);
  assert.equal(scrimShown({ sidebar: true, activity: false }, 720), true);
  assert.equal(scrimShown({ sidebar: true, activity: true }, 720), false);
  assert.equal(scrimShown({ sidebar: false, activity: true }, 721), false);
});

void test("scrimTap: closes the open panel (both end collapsed) and persists both", () => {
  const s = fakeStorage({ [SB]: "0" });
  const r = scrimTap();
  assert.deepEqual(r, {
    state: { sidebar: true, activity: true },
    persist: ["sidebar", "activity"],
  });
  persistPanels(s, r.state, r.persist);
  assert.deepEqual(Object.fromEntries(s.map), { [SB]: "1", [AC]: "1" });
});
