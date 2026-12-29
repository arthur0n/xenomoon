// The Mac check's report file (#255): the old report is kept as a dated copy, a kept copy is never
// overwritten, and an old report that cannot be read or kept leaves report.txt as it is. Temp
// folders only; every report text here is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { saveFile } from "./mac-check.js";
import { saveReport } from "./mac-check.report.js";

const T0 = Date.parse("2026-12-25T12:00:00.000Z");

/** @param {string} dir @param {string} name */
const read = (dir, name) => readFileSync(path.join(dir, name), "utf8");

test("two saves that give the same dated name keep both copies", () => {
  const dir = testTempDir("mac-report-");
  assert.equal(saveReport(dir, "made-up one", T0, saveFile), true);
  assert.equal(saveReport(dir, "made-up two", T0, saveFile), true);
  assert.equal(saveReport(dir, "made-up three", T0, saveFile), true);
  assert.deepEqual(readdirSync(dir).sort(), [
    "report-2026-12-25T12-00-00.000Z-2.txt",
    "report-2026-12-25T12-00-00.000Z.txt",
    "report.txt",
  ]);
  assert.equal(read(dir, "report-2026-12-25T12-00-00.000Z.txt"), "made-up one");
  assert.equal(read(dir, "report-2026-12-25T12-00-00.000Z-2.txt"), "made-up two");
  assert.equal(read(dir, "report.txt"), "made-up three");
});

test("an old report that cannot be read (not missing) is left as it is and the save fails", () => {
  const dir = testTempDir("mac-report-");
  const file = path.join(dir, "report.txt");
  writeFileSync(file, "made-up old", { mode: 0o600 });
  chmodSync(file, 0o000);
  try {
    assert.equal(saveReport(dir, "made-up new", T0, saveFile), false);
  } finally {
    chmodSync(file, 0o600);
  }
  assert.equal(read(dir, "report.txt"), "made-up old");
  assert.deepEqual(readdirSync(dir), ["report.txt"]);
});

test("a copy that cannot be written leaves report.txt as it is and the save fails", () => {
  const dir = testTempDir("mac-report-");
  writeFileSync(path.join(dir, "report.txt"), "made-up old");
  /** @type {string[]} */
  const names = [];
  /** @param {string} d @param {string} name @param {string} text */
  const save = (d, name, text) => {
    names.push(name);
    return name === "report.txt" ? saveFile(d, name, text) : false;
  };
  assert.equal(saveReport(dir, "made-up new", T0, save), false);
  assert.deepEqual(names, ["report-2026-12-25T12-00-00.000Z.txt"]);
  assert.equal(read(dir, "report.txt"), "made-up old");
});
