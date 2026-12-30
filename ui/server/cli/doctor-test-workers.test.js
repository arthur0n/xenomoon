// The test-workers row of doctor (#336): warns on a test config with no worker cap, silent on a
// capped one, never blocks. Temp projects only; the file list is given, except in the git cases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { configHasCap, testWorkersRows, uncappedTestConfigs } from "./doctor-test-workers.js";

const CAP = `import { availableParallelism } from "node:os";
export default defineConfig({
  test: {
    // Test runs share one machine: 4 workers from 8 cores up.
    ...(availableParallelism() >= 8 ? { maxWorkers: 4 } : {}),
  },
});
`;
const NO_CAP = `export default defineConfig({ test: { environment: "node" } });\n`;

/** Write `files` (relative path -> text) under `dir`; the list a fake git gives back.
 * @param {string} dir @param {Record<string, string>} files @returns {string[]} */
function project(dir, files) {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  return Object.keys(files);
}

test("a project with no cap: its config and its node --test script are named", () => {
  const dir = testTempDir("tw-nocap-");
  const files = project(dir, {
    "package.json": JSON.stringify({ scripts: { test: "vitest run", unit: "node --test a.test.js" } }), // prettier-ignore
    "vitest.config.js": NO_CAP,
  });
  const found = uncappedTestConfigs(dir, { listFiles: () => files });
  assert.deepEqual(found, ["vitest.config.js", 'package.json script "unit"']);
  const rows = testWorkersRows(found);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.ok, false);
  assert.equal(rows[0]?.hard, false, "a warning, never a block");
  assert.match(rows[0]?.label ?? "", /no cap of 4 from 8 cores up in vitest\.config\.js/);
  assert.match(rows[0]?.label ?? "", /can miss a cap from an imported config or an environment variable/); // prettier-ignore
});

test("a capped project: nothing found, no row", () => {
  const dir = testTempDir("tw-capped-");
  const files = project(dir, {
    "package.json": JSON.stringify({ scripts: { test: "vitest run", unit: "node --test $(node scripts/test-concurrency.js) a.test.js" } }), // prettier-ignore
    "vitest.config.js": CAP,
  });
  const found = uncappedTestConfigs(dir, { listFiles: () => files });
  assert.deepEqual(found, []);
  assert.deepEqual(testWorkersRows(found), []);
});

test("50%, a cap only in a comment, or 6 workers is no cap; one worker is", () => {
  assert.equal(configHasCap(`export default { maxWorkers: "50%" };`), false);
  assert.equal(configHasCap(`export default { /* maxWorkers: 4 */ };`), false);
  assert.equal(configHasCap(`export default { maxWorkers: 6 };`), false);
  assert.equal(configHasCap(`export default { maxWorkers: 2 };`), true);
  assert.equal(configHasCap(`export default { test: { fileParallelism: false } };`), true);
  assert.equal(configHasCap(`export default { maxWorkers: 25 };`), false, "the whole number");
});

test("Vitest pool options cap with the same number rule", () => {
  const forks = (/** @type {string} */ n) =>
    `export default { test: { poolOptions: { forks: { maxForks: ${n} } } } };`;
  assert.equal(configHasCap(forks("4")), true);
  assert.equal(configHasCap(forks("12")), false);
  assert.equal(configHasCap(`export default { test: { poolOptions: { threads: { maxThreads: 2 } } } };`), true); // prettier-ignore
});

test("scripts: a flag value over 4 or a percentage is no cap; a helper that prints the flag is", () => {
  const dir = testTempDir("tw-scripts-");
  const scripts = {
    a: "node --test --test-concurrency=8 a.test.js",
    b: "node --test --test-concurrency=4 a.test.js",
    c: "node --test $(node scripts/test-concurrency.js) a.test.js",
    d: "jest --maxWorkers=25%",
    e: "jest --maxWorkers=2",
    f: "jest --maxWorkers 25",
  };
  const files = project(dir, { "package.json": JSON.stringify({ scripts }) });
  assert.deepEqual(uncappedTestConfigs(dir, { listFiles: () => files }), [
    'package.json script "a"',
    'package.json script "d"',
    'package.json script "f"',
  ]);
});

test("jest: a jest key with no cap is named; a script with --runInBand is capped", () => {
  const dir = testTempDir("tw-jest-");
  const files = project(dir, {
    "package.json": JSON.stringify({ jest: { testEnvironment: "node" }, scripts: { test: "jest" } }), // prettier-ignore
    "pkg/b/package.json": JSON.stringify({ scripts: { test: "jest --runInBand", t2: "jest" } }),
  });
  assert.deepEqual(uncappedTestConfigs(dir, { listFiles: () => files }), [
    "package.json (jest)",
    'pkg/b/package.json script "t2"',
  ]);
});

test("a workspace: every repo is read and named; a vite config without a test block is no test config", () => {
  const dir = testTempDir("tw-ws-");
  project(dir, {
    ".xenomoon/workspace.json": JSON.stringify({ version: 1, repos: [ { name: "x", path: "x" }, { name: "y", path: "y" } ] }), // prettier-ignore
  });
  /** @type {Record<string, string[]>} */
  const lists = {
    [path.join(dir, "x")]: project(path.join(dir, "x"), {
      "package.json": "{}",
      "vite.config.js": "export default { plugins: [] };",
      "vitest.config.ts": CAP,
    }),
    [path.join(dir, "y")]: project(path.join(dir, "y"), {
      "package.json": "{}",
      "vite.config.js": NO_CAP,
    }),
  };
  const found = uncappedTestConfigs(dir, { listFiles: (d) => lists[d] ?? [] });
  assert.deepEqual(found, ["y/vite.config.js"]);
});

test("git: a folder that is no repo gives nothing; a repo is read from its tracked files", () => {
  assert.deepEqual(uncappedTestConfigs(testTempDir("tw-nogit-")), []);
  const dir = testTempDir("tw-git-");
  project(dir, { "package.json": "{}", "vitest.config.js": NO_CAP, "jest.config.js": NO_CAP });
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  for (const args of [
    ["init", "-q"],
    ["add", "package.json", "vitest.config.js"],
  ])
    assert.equal(spawnSync("git", args, { cwd: dir, env }).status, 0);
  assert.deepEqual(uncappedTestConfigs(dir), ["vitest.config.js"], "untracked jest.config.js unseen"); // prettier-ignore
});
