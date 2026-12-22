// The package.json `overrides` that close the indirect-package advisories (#229), checked
// against package.json and package-lock.json only: no network, no npm.
// (1) each override is an exact version, equals the lockfile's hoisted copy and is dated in
//     versionsResearched; (2) every lockfile copy of an advised package, nested ones too, is at
//     or above its fixed floor. The floors stand on their own: they still hold after an
//     override entry is removed, and a package gone from the lockfile passes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compareVersions } from "./check-deps-tools.js";

const ROOT = new URL("../../../", import.meta.url);

/** The lowest version without the advisory, per package (#229). */
const FLOORS = {
  "cross-spawn": "7.1.1",
  "proxy-addr": "2.0.8",
  "body-parser": "2.4.0",
  "fast-uri": "3.1.9",
  zod: "4.6.6",
  qs: "6.16.1",
  hono: "4.13.16",
  "@hono/node-server": "2.1.13",
  "ip-address": "10.7.4",
};

/** @typedef {{ overrides?: Record<string, string>,
 *              versionsResearched?: Record<string, string[]> }} Manifest */
/** @typedef {{ packages: Record<string, { version?: string }> }} Lock */

/** @param {string} file @returns {unknown} */
const readJson = (file) => JSON.parse(readFileSync(new URL(file, ROOT), "utf8"));
const readManifest = () => /** @type {Manifest} */ (readJson("package.json"));
const readLock = () => /** @type {Lock} */ (readJson("package-lock.json"));

/** Problems with the overrides: not exact, not what the lockfile holds, or not dated.
 * @param {Manifest} pkg @param {Lock} lock @returns {string[]} */
function overrideProblems(pkg, lock) {
  const dated = new Set(Object.values(pkg.versionsResearched ?? {}).flat());
  /** @type {string[]} */
  const out = [];
  for (const [name, version] of Object.entries(pkg.overrides ?? {})) {
    if (!/^\d+\.\d+\.\d+$/.test(version)) out.push(`${name}: "${version}" is not exact`);
    const locked = lock.packages[`node_modules/${name}`]?.version;
    if (locked !== version) out.push(`${name}: override ${version}, lockfile ${locked}`);
    if (!dated.has(name)) out.push(`${name}: not in versionsResearched`);
  }
  return out;
}

/** Every lockfile copy of a floored package, nested or hoisted, that is below its floor.
 * @param {Lock} lock @returns {string[]} */
function floorProblems(lock) {
  /** @type {string[]} */
  const out = [];
  for (const [path, entry] of Object.entries(lock.packages)) {
    const name = path.split("node_modules/").at(-1) ?? "";
    const floor = FLOORS[/** @type {keyof typeof FLOORS} */ (name)];
    if (!floor || !path.includes("node_modules/")) continue;
    if (!entry.version || compareVersions(entry.version, floor) < 0)
      out.push(`${path}: ${entry.version} is below ${floor}`);
  }
  return out;
}

test("the repo's overrides are exact, match the lockfile and are dated", () => {
  const pkg = readManifest();
  assert.deepEqual(overrideProblems(pkg, readLock()), []);
  for (const name of Object.keys(FLOORS)) assert.ok(pkg.overrides?.[name], name);
});

test("every lockfile copy of an advised package is at or above its floor", () => {
  assert.deepEqual(floorProblems(readLock()), []);
});

test("a range override, a lockfile mismatch and an undated override are each refused", () => {
  const lock = { packages: { "node_modules/qs": { version: "6.17.2" } } };
  const dated = { "2026-12-22": ["qs"] };
  assert.equal(
    overrideProblems({ overrides: { qs: "^6.17.2" }, versionsResearched: dated }, lock).length,
    2,
  );
  assert.equal(
    overrideProblems({ overrides: { qs: "6.17.1" }, versionsResearched: dated }, lock).length,
    1,
  );
  assert.equal(overrideProblems({ overrides: { qs: "6.17.2" } }, lock).length, 1);
});

test("a nested copy below its floor is refused; a package gone from the lockfile passes", () => {
  const lock = {
    packages: {
      "": { version: "0.0.0" },
      "node_modules/qs": { version: "6.17.2" },
      "node_modules/express/node_modules/qs": { version: "6.15.2" },
    },
  };
  assert.deepEqual(floorProblems(lock), [
    "node_modules/express/node_modules/qs: 6.15.2 is below 6.16.1",
  ]);
  assert.deepEqual(floorProblems({ packages: { "": { version: "0.0.0" } } }), []);
});
