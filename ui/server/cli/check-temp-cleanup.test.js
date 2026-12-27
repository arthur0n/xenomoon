// node:test coverage for check:temp-cleanup (#289): each rule has one case that fails and one
// that passes. The mkdtemp text is built by joining strings, so the check never flags this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { testTempDir } from "../../lib/test-temp-dir.js";
import {
  findMissingRule,
  findTempLeaks,
  isScanned,
  runCheck,
  TEMP_RULE,
} from "./check-temp-cleanup.js";

const MK = ["mkdtemp", "Sync"].join("");
const MK_ASYNC = ["mk", "dtemp"].join("");

/** @param {string} body @returns {number[]} the flagged lines */
const lines = (body) => findTempLeaks("ui/x.test.js", body).map((h) => h.line);

test("a folder made in tmpdir() is flagged with its line, whatever delete code the file has", () => {
  const src = [
    `const a = 1;`,
    `const dir = ${MK}(path.join(os.tmpdir(), "x-"));`,
    `after(() => rmSync(dir, { recursive: true, force: true }));`,
  ].join("\n");
  const hits = findTempLeaks("ui/x.test.js", src);
  assert.deepEqual(
    hits.map((h) => [h.file, h.line]),
    [["ui/x.test.js", 2]],
  );
  assert.match(hits[0]?.text ?? "", /os\.tmpdir\(\)/);
  assert.deepEqual(lines(`await fs.${MK_ASYNC}(join(tmpdir(), "y-"));`), [1]);
});

test("a folder made in TMPDIR or /tmp is flagged", () => {
  assert.deepEqual(lines(`${MK}(join(process.env.TMPDIR ?? "", "x-"));`), [1]);
  assert.deepEqual(lines(`${MK}("/tmp/xm-");`), [1]);
  assert.deepEqual(lines(`${MK}(\`\${tmpdir()}/x-\`);`), [1]);
});

test("a folder made inside another folder passes, and so do comments and strings", () => {
  assert.deepEqual(lines(`${MK}(path.join(root, "x-"));`), []);
  assert.deepEqual(lines(`${MK}(join(base, "tmp-"), "utf8");`), []);
  assert.deepEqual(lines(`// ${MK}(join(tmpdir(), "x-"))\nconst s = "${MK}(tmpdir())";`), []);
  assert.deepEqual(lines(`const d = testTempDir("x-");`), []);
});

test("only test, fixture and check files under ui are read, never the helper itself", () => {
  assert.equal(isScanned("ui/server/cli/a.test.js"), true);
  assert.equal(isScanned("ui/server/cli/a-test-support.js"), true);
  assert.equal(isScanned("ui/server/cli/a.fixture.js"), true);
  assert.equal(isScanned("ui/onboarding.check.js"), true);
  assert.equal(isScanned("ui/app/src/a.test.jsx"), true);
  assert.equal(isScanned("ui/server/cli/a.js"), false);
  assert.equal(isScanned("ui/server/cli/test.md"), false);
  assert.equal(isScanned("ui/lib/test-temp-dir.js"), false);
});

test("the rule part fails for each file without the sentence and passes when all carry it", () => {
  const spread = TEMP_RULE.sentence.replace(/ /g, "\n   ");
  /** @param {string} rel */
  const all = (rel) => `# ${rel}\n${spread}\n`;
  assert.deepEqual(findMissingRule(all), []);
  const [first = "", ...rest] = TEMP_RULE.files;
  /** @param {string} rel */
  const lacksFirst = (rel) => (rel === first ? "Temp files: be tidy." : all(rel));
  assert.deepEqual(findMissingRule(lacksFirst), [first]);
  assert.deepEqual(
    findMissingRule(() => null),
    [first, ...rest],
  );
});

test("runCheck reads only the scanned files, keeps --under, and skips the rule on request", () => {
  /** @type {Record<string, string>} */
  const repo = {
    "ui/lib/a.test.js": `${MK}(join(tmpdir(), "a-"));`,
    "ui/server/b.test.js": `${MK}(join(tmpdir(), "b-"));`,
    "ui/server/c.js": `${MK}(join(tmpdir(), "c-"));`,
  };
  /** @param {string} rel */
  const read = (rel) => repo[rel] ?? null;
  const files = Object.keys(repo);
  const r = runCheck({ files, read });
  assert.equal(r.scanned, 2);
  assert.deepEqual(
    r.leaks.map((h) => h.file),
    ["ui/lib/a.test.js", "ui/server/b.test.js"],
  );
  assert.deepEqual(r.missing, TEMP_RULE.files);
  const u = runCheck({ files, read, under: "ui/server/", rule: false });
  assert.deepEqual(
    u.leaks.map((h) => h.file),
    ["ui/server/b.test.js"],
  );
  assert.deepEqual(u.missing, []);
});

test("the three real files carry the rule sentence", () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  /** @param {string} rel */
  const read = (rel) => {
    try {
      return readFileSync(path.join(root, rel), "utf8");
    } catch {
      return null;
    }
  };
  assert.deepEqual(findMissingRule(read), []);
});

test("the CLI refuses a planted leaking test file in a git repo and passes it once converted", () => {
  const repo = testTempDir("xm-tempcheck-");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  spawnSync("git", ["init", "-q", repo], { env });
  for (const rel of TEMP_RULE.files) {
    mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    writeFileSync(path.join(repo, rel), `${TEMP_RULE.sentence}\n`);
  }
  const planted = path.join(repo, "ui", "leak.test.js");
  const cli = () =>
    spawnSync(process.execPath, [fileURLToPath(new URL("./check-temp-cleanup.js", import.meta.url)), "--root", repo], { encoding: "utf8", env }); // prettier-ignore
  writeFileSync(planted, `const a = 1;\nconst d = ${MK}(join(tmpdir(), "leak-"));\n`);
  const red = cli();
  assert.equal(red.status, 1, red.stdout);
  assert.match(red.stderr, /ui\/leak\.test\.js:2: /);
  writeFileSync(planted, `const a = 1;\nconst d = testTempDir("leak-");\n`);
  const green = cli();
  assert.equal(green.status, 0, green.stderr);
  assert.match(green.stdout, /✓ temp-cleanup: 1 test files/);
});
