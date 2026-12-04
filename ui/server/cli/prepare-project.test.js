// prepare-project.js step 1d (#124): the way of working goes through the one writer, create-only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readWaysOfWorking, writeWaysOfWorking } from "../../lib/ways-of-working.js";
import { recordWaysOfWorking } from "./prepare-project.js";

const PIM = /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "ci" });

/** @param {(dir: string, logs: string[]) => void} fn */
function withTmp(fn) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-prep-")));
  /** @type {string[]} */
  const logs = [];
  const { log, warn } = console;
  console.log = console.warn = (/** @type {unknown} */ m) => void logs.push(String(m));
  try {
    fn(dir, logs);
  } finally {
    console.log = log;
    console.warn = warn;
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a fresh project gets the block through the writer, and no branch-model file", () => {
  withTmp((dir) => {
    recordWaysOfWorking(dir, PIM);
    assert.deepEqual(readWaysOfWorking(dir), PIM);
    assert.equal(existsSync(path.join(dir, ".xenomoon", "branch-model")), false);
  });
});

test("an existing valid block is kept and said so", () => {
  withTmp((dir, logs) => {
    const own = { way: "push-to-main", main: "main", goLive: "none" };
    assert.ok(writeWaysOfWorking(dir, own));
    recordWaysOfWorking(dir, PIM);
    assert.deepEqual(readWaysOfWorking(dir), own);
    assert.match(
      logs.join("\n"),
      /already records its way of working \(push-to-main\) — keeping it/,
    );
  });
});

// new.js prints the one "not recorded" line on a non-interactive install; this prints none.
test("no block to write leaves the project unrecorded and prints nothing", () => {
  withTmp((dir, logs) => {
    recordWaysOfWorking(dir, null);
    assert.equal(readWaysOfWorking(dir), null);
    assert.deepEqual(logs, []);
  });
});
