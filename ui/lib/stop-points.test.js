// stop-points.js (#151): the route per way, fixed labels, project meanings, stopAllows.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  STOP_IDS,
  STOP_LABELS,
  STOP_MOVES,
  landingPoint,
  routeStop,
  stopAllows,
  stopLandsOnMain,
  stopOfLabel,
  stopPoints,
  stopRoute,
} from "./stop-points.js";

/** @typedef {import("./ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @type {WaysOfWorking} */
const PUSH = { way: "push-to-main", main: "trunk", goLive: "none" };
/** @type {WaysOfWorking} */
const MAIN = { way: "pr-into-main", main: "trunk", goLive: "ci" };
/** @type {WaysOfWorking} */
const DEV = { way: "pr-into-develop", main: "trunk", develop: "dev", goLive: "ci" };

test("each route lists its stop ids in order; no recorded way lists them all", () => {
  assert.deepEqual(stopRoute(PUSH), ["no-commit", "commit", "push"]);
  assert.deepEqual(stopRoute(MAIN), ["no-commit", "commit", "push", "pr", "merged", "live"]);
  assert.deepEqual(stopRoute(DEV), [...STOP_IDS, "live"]);
  // #201: `live` ends the route only when CI deploys (goLive "ci").
  assert.deepEqual(stopRoute({ ...PUSH, goLive: "ci" }), ["no-commit", "commit", "push", "live"]);
  assert.deepEqual(stopRoute({ ...MAIN, goLive: "none" }), [
    "no-commit",
    "commit",
    "push",
    "pr",
    "merged",
  ]);
  assert.deepEqual(stopRoute({ ...DEV, goLive: "none" }), [...STOP_IDS]);
  assert.deepEqual(STOP_IDS, [
    "no-commit",
    "commit",
    "push",
    "pr",
    "merged",
    "pr-main",
    "merged-main",
  ]);
  assert.deepEqual(stopRoute(null), [...STOP_IDS]);
  assert.deepEqual(
    stopPoints(MAIN).map((p) => p.id),
    stopRoute(MAIN),
  );
});

test("labels are the same fixed strings in every project; only the live point says go live", () => {
  const other = { ...DEV, main: "main", develop: "develop" };
  for (const ways of [PUSH, MAIN, DEV, other, null]) {
    for (const p of stopPoints(ways)) {
      assert.equal(p.label, STOP_LABELS[p.id]);
      if (p.id === "live") assert.equal(p.label, "go live");
      else assert.doesNotMatch(`${p.label} ${p.meaning}`, /go live/i);
    }
  }
});

test("goLive ci (#201): live means deploy now; the landing point waits for the next deploy", () => {
  const m = Object.fromEntries(stopPoints(MAIN).map((p) => [p.id, p.meaning]));
  assert.match(m.live ?? "", /`trunk`.*starts the deploy now and waits for it/);
  assert.match(m.merged ?? "", /Merged into `trunk`\..*next scheduled deploy/);
  const none = stopPoints({ ...MAIN, goLive: "none" })
    .map((p) => p.meaning)
    .join(" ");
  assert.doesNotMatch(none, /deploy/);
  assert.equal(stopOfLabel("go live"), "live");
  assert.equal(routeStop("live", MAIN), "live");
  assert.equal(routeStop("live", { ...MAIN, goLive: "none" }), "merged");
  assert.equal(landingPoint(MAIN), "merged");
  assert.equal(stopLandsOnMain("live", MAIN), true);
  assert.equal(stopAllows("live", "merge", MAIN), true);
});

test("meanings name the project's branches", () => {
  const dev = Object.fromEntries(stopPoints(DEV).map((p) => [p.id, p.meaning]));
  assert.match(dev.pr ?? "", /into `dev`/);
  assert.match(dev.merged ?? "", /into `dev`.*`trunk`/);
  assert.match(dev["pr-main"] ?? "", /`dev` into `trunk`/);
  assert.match(dev["merged-main"] ?? "", /`dev` merged into `trunk`/);
  const main = Object.fromEntries(stopPoints(MAIN).map((p) => [p.id, p.meaning]));
  assert.match(main.pr ?? "", /into `trunk`/);
  assert.match(main.merged ?? "", /into `trunk`/);
  const push = Object.fromEntries(stopPoints(PUSH).map((p) => [p.id, p.meaning]));
  assert.match(push.push ?? "", /to `trunk`/);
});

test("no recorded way: every meaning says the way of working is not recorded", () => {
  for (const p of stopPoints(null)) assert.match(p.meaning, /not recorded/);
  assert.doesNotMatch(stopPoints(MAIN)[3]?.meaning ?? "", /not recorded/);
});

test("commit and push: refused before their point, allowed at or past it", () => {
  assert.equal(stopAllows("no-commit", "commit", MAIN), false);
  assert.equal(stopAllows("commit", "commit", MAIN), true);
  assert.equal(stopAllows("commit", "push", DEV), false);
  assert.equal(stopAllows("pr", "push", DEV), true);
});

test("pr-into-main: merge (into main) needs merged; pr needs pr", () => {
  assert.equal(stopAllows("pr", "merge", MAIN), false);
  assert.equal(stopAllows("merged", "merge", MAIN), true);
  assert.equal(stopAllows("push", "pr", MAIN), false);
  assert.equal(stopAllows("pr", "pr", MAIN), true);
});

test("pr-into-develop: merge is into develop, merge-main needs merged-main", () => {
  assert.equal(stopAllows("pr", "merge", DEV), false);
  assert.equal(stopAllows("merged", "merge", DEV), true);
  assert.equal(stopAllows("merged", "merge-main", DEV), false);
  assert.equal(stopAllows("pr-main", "merge-main", DEV), false);
  assert.equal(stopAllows("merged-main", "merge-main", DEV), true);
});

test("pr-into-develop: the develop → main pull request (pr-main) is refused at merged, allowed at pull request to main opened", () => {
  assert.equal(stopAllows("merged", "pr-main", DEV), false);
  assert.equal(stopAllows("pr-main", "pr-main", DEV), true);
  assert.equal(stopAllows("merged-main", "pr-main", DEV), true);
  assert.equal(stopAllows("pr", "pr", DEV), true);
});

test("pr-main is off the route under push-to-main and pr-into-main, at every stop", () => {
  for (const [ways, stops] of /** @type {const} */ ([
    [PUSH, ["push", "live"]],
    [MAIN, ["merged", "live"]],
  ])) {
    for (const stop of stops)
      assert.equal(stopAllows(stop, "pr-main", ways), false, `${ways.way} ${stop}`);
  }
});

test("push-to-main: push lands on main; moves off the route are never allowed", () => {
  assert.equal(stopAllows("commit", "push", PUSH), false);
  assert.equal(stopAllows("push", "push", PUSH), true);
  for (const move of /** @type {const} */ (["pr", "merge", "merge-main"])) {
    assert.equal(stopAllows("push", move, PUSH), false);
  }
  assert.equal(stopAllows("merged", "merge-main", MAIN), false);
});

test("legacy live is the route's last point", () => {
  assert.equal(stopAllows("live", "merge", MAIN), true);
  assert.equal(stopAllows("live", "merge-main", DEV), true);
  assert.equal(stopAllows("merged", "merge-main", DEV), false);
  assert.equal(stopAllows("live", "push", PUSH), true);
  assert.equal(stopAllows("live", "merge-main", null), true);
});

test("unknown, none, unclear and off-route stops refuse every move", () => {
  for (const stop of ["none", "unclear", "go live", "", undefined, "merged-main"]) {
    for (const move of STOP_MOVES)
      assert.equal(stopAllows(stop, move, MAIN), false, `${stop} ${move}`);
  }
  assert.equal(stopAllows("merged-main", "commit", DEV), true);
  assert.equal(routeStop("pr-main", MAIN), null);
  assert.equal(routeStop("pr-main", DEV), "pr-main");
  assert.equal(stopAllows("merged", /** @type {any} */ ("bogus"), MAIN), false);
});

test("stopPoints lists exactly the route's ids in order, each with its fixed label", () => {
  const ids = (/** @type {WaysOfWorking | null} */ w) => stopPoints(w).map((p) => p.id);
  assert.deepEqual(ids(PUSH), ["no-commit", "commit", "push"]);
  assert.deepEqual(ids(MAIN), ["no-commit", "commit", "push", "pr", "merged", "live"]);
  assert.deepEqual(ids({ ...MAIN, goLive: "none" }), [
    "no-commit",
    "commit",
    "push",
    "pr",
    "merged",
  ]);
  assert.deepEqual(ids(DEV), [
    "no-commit",
    "commit",
    "push",
    "pr",
    "merged",
    "pr-main",
    "merged-main",
    "live",
  ]);
  assert.deepEqual(ids(null), [...STOP_IDS]);
  assert.deepEqual(
    stopPoints(PUSH).map((p) => p.label),
    ["no commit", "commit", "push"],
  );
});

test("a custom main and develop name reaches every meaning that names a branch, the default names never do", () => {
  const meaning = (/** @type {WaysOfWorking} */ w) =>
    Object.fromEntries(stopPoints(w).map((p) => [p.id, p.meaning]));
  const push = meaning({ way: "push-to-main", main: "release", goLive: "none" });
  assert.match(push.commit ?? "", /on `release`/);
  assert.match(push.push ?? "", /to `release`/);
  const main = meaning({ way: "pr-into-main", main: "release", goLive: "ci" });
  assert.match(main.pr ?? "", /into `release`/);
  assert.match(main.merged ?? "", /into `release`/);
  const dev = meaning({
    way: "pr-into-develop",
    main: "release",
    develop: "next",
    goLive: "ci",
  });
  assert.match(dev.pr ?? "", /into `next`/);
  assert.match(dev.merged ?? "", /into `next`.*`release`/);
  assert.match(dev["pr-main"] ?? "", /`next` into `release`/);
  assert.match(dev["merged-main"] ?? "", /`next` merged into `release`/);
  for (const m of [push, main, dev]) {
    for (const text of Object.values(m)) assert.doesNotMatch(text, /`(main|develop|trunk|dev)`/);
  }
});

/**
 * Expected moves a legacy value allows, in STOP_MOVES order: commit, push, pr, merge, merge-main, pr-main.
 * Written out by hand, not derived from the route.
 * @type {Array<[string, WaysOfWorking | null, Record<string, boolean[]>]>}
 */
const LEGACY = [
  [
    "push-to-main",
    PUSH,
    {
      pr: [false, false, false, false, false, false],
      merged: [false, false, false, false, false, false],
      live: [true, true, false, false, false, false],
    },
  ],
  [
    "pr-into-main",
    MAIN,
    {
      pr: [true, true, true, false, false, false],
      merged: [true, true, true, true, false, false],
      live: [true, true, true, true, false, false],
    },
  ],
  [
    "pr-into-develop",
    DEV,
    {
      pr: [true, true, true, false, false, false],
      merged: [true, true, true, true, false, false],
      live: [true, true, true, true, true, true],
    },
  ],
  [
    "no recorded way",
    null,
    {
      pr: [true, true, true, false, false, false],
      merged: [true, true, true, true, false, false],
      live: [true, true, true, true, true, true],
    },
  ],
];

for (const [name, ways, expected] of LEGACY) {
  test(`legacy pr, merged and live on ${name}: every move gets its own answer`, () => {
    for (const [stop, row] of Object.entries(expected)) {
      STOP_MOVES.forEach((move, i) => {
        assert.equal(stopAllows(stop, move, ways), row[i], `${name}: ${stop} ${move}`);
      });
    }
  });
}

test("stopOfLabel: each fixed label gives its id, legacy go live gives live, anything else null", () => {
  for (const id of STOP_IDS) assert.equal(stopOfLabel(` ${STOP_LABELS[id]} `), id);
  assert.equal(stopOfLabel("go live"), "live");
  for (const v of [null, undefined, "", "No commit", "no-commit", 3])
    assert.equal(stopOfLabel(v), null);
});

test("landingPoint: push on push-to-main, merged on pr-into-main, merged-main on pr-into-develop and with no way", () => {
  assert.equal(landingPoint(PUSH), "push");
  assert.equal(landingPoint(MAIN), "merged");
  assert.equal(landingPoint(DEV), "merged-main");
  assert.equal(landingPoint(null), "merged-main", "the full list, as stopRoute(null)");
});

test("stopLandsOnMain: the landing point of each way lands on main", () => {
  assert.equal(stopLandsOnMain("push", PUSH), true);
  assert.equal(stopLandsOnMain("merged", MAIN), true);
  assert.equal(stopLandsOnMain("merged-main", DEV), true);
});

test("stopLandsOnMain: a point before the landing point does not", () => {
  assert.equal(stopLandsOnMain("commit", PUSH), false);
  assert.equal(stopLandsOnMain("pr", MAIN), false);
  assert.equal(stopLandsOnMain("merged", DEV), false);
  assert.equal(stopLandsOnMain("pr-main", DEV), false);
});

test("stopLandsOnMain: the legacy live lands on main on every way", () => {
  for (const w of [PUSH, MAIN, DEV]) assert.equal(stopLandsOnMain("live", w), true, w.way);
});

test("stopLandsOnMain: no recorded way never lands, whatever the stop", () => {
  for (const s of ["push", "merged", "merged-main", "live"]) {
    assert.equal(stopLandsOnMain(s, null), false, s);
  }
});

test("stopLandsOnMain: none, unclear, unknown, null and ids off the route do not land", () => {
  for (const s of ["none", "unclear", "deploy", null, undefined]) {
    assert.equal(stopLandsOnMain(s, MAIN), false, String(s));
  }
  assert.equal(stopLandsOnMain("merged-main", MAIN), false);
  assert.equal(stopLandsOnMain("merged", PUSH), false);
});

test("live (#201): last on every way's route under goLive ci, absent under none; every move on the route is allowed at live", () => {
  for (const base of [PUSH, MAIN, DEV]) {
    const ci = { ...base, goLive: /** @type {const} */ ("ci") };
    const none = { ...base, goLive: /** @type {const} */ ("none") };
    assert.equal(stopRoute(ci).at(-1), "live", base.way);
    assert.equal(stopRoute(none).includes("live"), false, base.way);
    assert.equal(stopLandsOnMain("live", ci), true, base.way);
    for (const move of STOP_MOVES) {
      /** @type {Record<string, import("./stop-points.js").StopId>} */
      const reaches = { commit: "commit", push: "push", pr: "pr", merge: "merged", "merge-main": "merged-main", "pr-main": "pr-main" }; // prettier-ignore
      const onRoute = stopRoute(ci).includes(/** @type {import("./stop-points.js").StopId} */ (reaches[move])); // prettier-ignore
      assert.equal(stopAllows("live", move, ci), onRoute, `${base.way} ${move}`);
    }
  }
});

test("live (#201): without a live point the stored live collapses to the route's last point, also with no way", () => {
  assert.equal(routeStop("live", PUSH), "push");
  assert.equal(routeStop("live", { ...DEV, goLive: "none" }), "merged-main");
  assert.equal(routeStop("live", null), "merged-main");
  assert.equal(stopAllows("live", "push", PUSH), true);
  assert.equal(stopAllows("live", "pr", PUSH), false, "pr is not on the push-to-main route");
});
