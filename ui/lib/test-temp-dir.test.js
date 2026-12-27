// node:test coverage for testTempDir: a child process makes folders, ends by exit 1, SIGINT or
// SIGTERM, and leaves none behind. The child's folders are made inside this test's own folder,
// which testTempDir deletes when this process ends.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseJSON } from "./json.js";
import { testTempDir } from "./test-temp-dir.js";

const helperUrl = new URL("./test-temp-dir.js", import.meta.url).href;

/** Run a child that makes two folders in `base`, prints them, then ends as `end` says.
 * @param {string} base @param {string} end JS run after the folders are made
 * @param {string} [cwd] the child's working folder */
function runChild(base, end, cwd) {
  const code = [
    `import { testTempDir } from ${JSON.stringify(helperUrl)};`,
    `const a = testTempDir("child-a-", ${JSON.stringify(base)});`,
    `const b = testTempDir("child-b-", ${JSON.stringify(base)});`,
    `process.stdout.write(JSON.stringify([a, b]));`,
    end,
  ].join("\n");
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    timeout: 10_000,
    cwd,
  });
  const dirs = /** @type {string[]} */ (parseJSON(r.stdout));
  return { dirs, status: r.status, signal: r.signal };
}

for (const [name, end, want] of /** @type {const} */ ([
  ["exit 1", "process.exit(1);", { status: 1, signal: null }],
  [
    "SIGINT",
    "process.kill(process.pid, 'SIGINT'); setTimeout(() => {}, 5000);",
    { status: null, signal: "SIGINT" },
  ],
  [
    "SIGTERM",
    "process.kill(process.pid, 'SIGTERM'); setTimeout(() => {}, 5000);",
    { status: null, signal: "SIGTERM" },
  ],
])) {
  test(`a child ended by ${name} leaves no folder and ends the same way`, () => {
    const base = testTempDir("xm-ttd-");
    const r = runChild(base, end);
    assert.equal(r.dirs.length, 2);
    assert.notEqual(r.dirs[0], r.dirs[1]);
    for (const dir of r.dirs) assert.equal(path.dirname(dir), base, "made in base");
    assert.deepEqual(readdirSync(base), []);
    assert.deepEqual({ status: r.status, signal: r.signal }, want);
  });
}

test("a relative base is made absolute, so a chdir before the exit still deletes the folders", () => {
  const root = testTempDir("xm-ttd-rel-");
  mkdirSync(path.join(root, "sub"));
  const r = runChild("sub", "process.chdir('/'); process.exit(0);", root);
  assert.deepEqual(readdirSync(path.join(root, "sub")), []);
  for (const dir of r.dirs) assert.ok(path.isAbsolute(dir), dir);
  assert.equal(r.status, 0);
});

test("a folder is made in the system temp folder by default and exists until the end", () => {
  const dir = testTempDir("xm-ttd-default-");
  assert.equal(path.dirname(dir), path.resolve(tmpdir()));
  assert.ok(existsSync(dir));
});
