// node:test coverage for the cost of temp-leftovers on a big temp folder (#289): the real one held
// about 683,000 entries and the old lister gave no output in 900 s. An entry whose name is no test
// folder is never stat-ed or opened, the lsof list is read once, and progress goes to stderr.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { HOLD_MS, inUse } from "./temp-leftovers.rules.js";
import { TICK_EVERY, planBase, progressPrinter } from "./temp-leftovers.js";

/** @typedef {import("./temp-leftovers.rules.js").Context} Context */

const UID = process.getuid?.() ?? 0;

/** @param {Partial<Context>} over @returns {Context} */
const ctx = (over = {}) => ({
  kind: "test",
  now: Date.now() + 3 * HOLD_MS,
  uid: UID,
  keep: [],
  prefixes: new Set(["x-"]),
  traces: [],
  open: [],
  ...over,
});

/** A file system that records every path it is asked about. @param {import("./temp-leftovers.js").FsApi} inner */
function counting(inner) {
  /** @type {string[]} */
  const touched = [];
  return {
    touched,
    fs: {
      readdir: (/** @type {string} */ d) => (touched.push(d), inner.readdir(d)),
      lstat: (/** @type {string} */ p) => (touched.push(p), inner.lstat(p)),
    },
  };
}

test("a real temp folder: only entries with a test prefix are stat-ed or opened", () => {
  const dir = realpathSync(testTempDir("temp-leftovers-"));
  for (let i = 0; i < 300; i++) {
    if (i % 2) writeFileSync(path.join(dir, `other-${i}`), "");
    else mkdirSync(path.join(dir, `other-${i}`, "in"), { recursive: true });
  }
  for (const n of [".hidden", "claude-AbC123", "y-AbC123", "x-AbC12"]) mkdirSync(path.join(dir, n));
  for (const n of ["x-Zzz999", "x-AbC123", "x-Kep123"]) mkdirSync(path.join(dir, n, "in"), { recursive: true }); // prettier-ignore
  const { fs, touched } = counting({ readdir: (d) => readdirSync(d), lstat: (p) => lstatSync(p) });
  const rows = planBase(dir, ctx({ keep: ["x-Kep*"] }), fs);
  assert.deepEqual(
    rows.map((r) => [path.basename(r.path), r.verdict, r.why]),
    [
      ["x-AbC123", "delete", "a test folder"],
      ["x-Kep123", "kept", "--keep"],
      ["x-Zzz999", "delete", "a test folder"],
    ],
  );
  const outside = touched.filter((p) => p !== dir && !/\/x-(AbC123|Kep123|Zzz999)(\/|$)/.test(p));
  assert.deepEqual(outside, []);
});

test("20,000 entries with other names cost no file system call", () => {
  const names = Array.from({ length: 20_000 }, (_, i) => `other-${i}`);
  names.splice(7_000, 0, "x-AbC123");
  const dirStat = /** @type {import("node:fs").Stats} */ (
    /** @type {unknown} */ ({
      isSymbolicLink: () => false,
      isDirectory: () => true,
      size: 1,
      uid: UID,
      dev: 1,
      ino: 2,
      mtimeMs: 0,
      birthtimeMs: 0,
      ctimeMs: 0,
    })
  );
  const { fs, touched } = counting({ readdir: (d) => (d === "/T" ? names : []), lstat: () => dirStat }); // prettier-ignore
  const start = performance.now();
  const rows = planBase("/T", ctx(), fs);
  const ms = performance.now() - start;
  assert.deepEqual(rows.map((r) => [r.path, r.verdict]), [["/T/x-AbC123", "delete"]]); // prettier-ignore
  assert.deepEqual(touched, ["/T", "/T/x-AbC123", "/T/x-AbC123"]);
  assert.ok(ms < 500, `planBase took ${ms} ms`);
});

test("the lsof list is read once, not once per folder, and keeps the same answers", () => {
  const paths = Array.from({ length: 5_000 }, (_, i) => `/T/x-${i}/f`).concat("/T/x-AbC1234");
  let reads = 0;
  const open = new Proxy(paths, {
    get(t, k, r) {
      if (typeof k === "string" && /^\d+$/.test(k)) reads++;
      return /** @type {unknown} */ (Reflect.get(t, k, r));
    },
  });
  for (let i = 0; i < 1_000; i++) assert.equal(inUse(`/T/x-${i}`, open), true);
  assert.equal(inUse("/T/x-AbC123", open), false);
  assert.equal(inUse("/T/x-AbC1234", open), true);
  assert.equal(inUse("/T", open), true);
  assert.equal(inUse("/T/x-1/f/g", open), false);
  assert.ok(reads <= paths.length * 2, `${reads} reads of the lsof list`);
});

test("progress goes to stderr at most every 2 s, and once at the end of each base", () => {
  /** @type {string[]} */
  const lines = [];
  let now = 0;
  const tick = progressPrinter(
    (l) => lines.push(l),
    () => now,
  );
  const names = Array.from({ length: TICK_EVERY * 3 }, (_, i) => `other-${i}`);
  planBase("/T", ctx(), { readdir: () => names, lstat: () => assert.fail("no stat") }, (p) => {
    now += 1500;
    tick(p);
  });
  assert.deepEqual(lines, [
    "temp-leftovers: /T: 0 of 15000 entries read, 0 checked on disk\n",
    `temp-leftovers: /T: ${TICK_EVERY * 2} of 15000 entries read, 0 checked on disk\n`,
    "temp-leftovers: /T: 15000 of 15000 entries read, 0 checked on disk, done\n",
  ]);
});
