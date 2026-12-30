// The worker flag of the framework's own test run (#336). The core count is given, never read
// from this machine. Importing the helper here also means a helper that cannot load turns the run
// red, while the shell in `test:run` would hide it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseJSON } from "../../lib/json.js";
import { concurrencyFlag } from "./test-concurrency.js";
import { testWorkerCap, TEST_WORKERS, CAP_FROM_CORES } from "../../lib/test-workers.js";

test("4 workers from 8 cores up", () => {
  assert.equal(TEST_WORKERS, 4);
  assert.equal(CAP_FROM_CORES, 8);
  assert.equal(concurrencyFlag(8), "--test-concurrency=4");
  assert.equal(concurrencyFlag(12), "--test-concurrency=4");
  assert.equal(testWorkerCap(12), 4);
});

test("under 8 cores no flag: node's default is kept", () => {
  assert.equal(concurrencyFlag(4), "");
  assert.equal(concurrencyFlag(7), "");
  assert.equal(testWorkerCap(4), null);
});

test("run as a program: it prints the flag from 8 cores up and nothing below, exit 0", () => {
  const helper = fileURLToPath(new URL("./test-concurrency.js", import.meta.url));
  const run = (/** @type {string} */ cores) =>
    spawnSync(process.execPath, [helper, `--cores=${cores}`], { encoding: "utf8" });
  const big = run("12");
  assert.equal(big.status, 0);
  assert.equal(big.stdout, "--test-concurrency=4\n");
  const small = run("4");
  assert.equal(small.status, 0);
  assert.equal(small.stdout, "");
});

test("test:run puts the helper's flag on its node --test call", () => {
  const text = readFileSync(new URL("../../../package.json", import.meta.url), "utf8");
  const pkg = /** @type {{ scripts: Record<string, string> }} */ (parseJSON(text));
  assert.match(
    pkg.scripts["test:run"] ?? "",
    /node --import \.\/ui\/jsx-test-loader\.js --test \$\(node ui\/server\/cli\/test-concurrency\.js\) \$\(find /,
  );
});
