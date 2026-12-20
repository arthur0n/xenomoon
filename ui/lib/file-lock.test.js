import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { isLockTimeout, withFileLock } from "./file-lock.js";

/** A fresh target path in a temp folder. @returns {string} */
const target = () => path.join(mkdtempSync(path.join(tmpdir(), "xm-lock-")), "alpha-app.json");

test("withFileLock: a lock older than the stale time is taken over", () => {
  const file = target();
  writeFileSync(`${file}.xm-lock`, "1");
  const old = (Date.now() - 60_000) / 1000;
  utimesSync(`${file}.xm-lock`, old, old);
  assert.equal(
    withFileLock(file, () => "ran", { waitMs: 500 }),
    "ran",
  );
  assert.equal(existsSync(`${file}.xm-lock`), false);
});

test("withFileLock: a fresh lock held by another is waited for, then a timeout error", () => {
  const file = target();
  writeFileSync(`${file}.xm-lock`, "1");
  assert.throws(
    () => withFileLock(file, () => "ran", { waitMs: 50 }),
    (err) => isLockTimeout(err),
  );
});

test("withFileLock: the lock is removed after fn throws, and the throw passes through", () => {
  const file = target();
  assert.throws(
    () =>
      withFileLock(file, () => {
        throw new Error("boom");
      }),
    /boom/,
  );
  assert.equal(existsSync(`${file}.xm-lock`), false);
});

test("withFileLock: the lock's folder is made when it is missing", () => {
  const file = path.join(path.dirname(target()), "home", "alpha-site.json");
  assert.equal(
    withFileLock(file, () => existsSync(`${file}.xm-lock`)),
    true,
  );
});
