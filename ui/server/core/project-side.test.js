// project-side.js (#62): the gitignore block and the project log dir the boot ensures.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import {
  ensureIgnores,
  ensureLogDir,
  ensurePrettierIgnore,
  requiredIgnores,
  tryEnsureIgnores,
} from "./project-side.js";

test("#334: only the install ignores .claude/library/; a server start adds no line", () => {
  const boot = testTempDir("xm-projside-");
  tryEnsureIgnores(boot, false);
  assert.ok(!readFileSync(path.join(boot, ".gitignore"), "utf8").includes(".claude/library/"));
  const install = testTempDir("xm-projside-");
  ensureIgnores(install, false, true);
  assert.ok(readFileSync(path.join(install, ".gitignore"), "utf8").split("\n").includes(".claude/library/")); // prettier-ignore
});

/** Run `fn` with a fresh temp dir (removed when the run ends). @param {(dir: string) => void} fn */
function withTmp(fn) {
  fn(testTempDir("xm-projside-"));
}

/** @param {string} dir */
const lines = (dir) => readFileSync(path.join(dir, ".gitignore"), "utf8").split(/\r?\n/);

test("ensureIgnores writes the block with .xenomoon/ and .claude/projects/ when no .gitignore", () => {
  withTmp((dir) => {
    ensureIgnores(dir, false);
    const l = lines(dir);
    assert.ok(l.includes(".xenomoon/"));
    assert.ok(l.includes(".claude/projects/"));
    assert.ok(!l.includes("/tools/"));
  });
});

test("ensureIgnores is idempotent: a second run changes nothing", () => {
  withTmp((dir) => {
    ensureIgnores(dir, true);
    const before = readFileSync(path.join(dir, ".gitignore"), "utf8");
    ensureIgnores(dir, true);
    assert.equal(readFileSync(path.join(dir, ".gitignore"), "utf8"), before);
  });
});

test("ensureIgnores with materializes adds the four working-dir entries", () => {
  withTmp((dir) => {
    ensureIgnores(dir, true);
    const l = lines(dir);
    for (const p of ["/tools/", "/library", "/x-shared-assets", "/transcripts/"]) {
      assert.ok(l.includes(p), p);
    }
  });
});

test("ensureIgnores appends to an existing .gitignore, keeping its first line", () => {
  withTmp((dir) => {
    writeFileSync(path.join(dir, ".gitignore"), "node_modules/\n");
    ensureIgnores(dir, false);
    const l = lines(dir);
    assert.equal(l[0], "node_modules/");
    assert.ok(l.includes(".xenomoon/"));
  });
});

test("requiredIgnores lists the two always rules, plus the four working-dir rules in written order", () => {
  const base = [".xenomoon/", ".claude/projects/"];
  assert.deepEqual(requiredIgnores(false), base);
  assert.deepEqual(requiredIgnores(true), [
    ...base,
    "/tools/",
    "/library",
    "/x-shared-assets",
    "/transcripts/",
  ]);
  withTmp((dir) => {
    ensureIgnores(dir, true);
    assert.deepEqual(lines(dir).slice(1, -1), requiredIgnores(true));
  });
});

test("ensureLogDir creates <dir>/.xenomoon/logs in an existing project and reports created", () => {
  withTmp((dir) => {
    const res = ensureLogDir(dir);
    const want = path.join(dir, ".xenomoon", "logs");
    assert.deepEqual(res, { created: true, dir: want });
    assert.ok(statSync(want).isDirectory());
  });
});

test("ensureLogDir refuses a missing project dir: nothing created, reason returned", () => {
  withTmp((dir) => {
    const missing = path.join(dir, "no-such-project");
    const res = ensureLogDir(missing);
    assert.deepEqual(res, {
      created: false,
      dir: path.join(missing, ".xenomoon", "logs"),
      reason: "no project dir",
    });
    assert.equal(existsSync(missing), false);
  });
});

test("tryEnsureIgnores on a read-only .gitignore refuses with the file named, never throws", () => {
  withTmp((dir) => {
    const file = path.join(dir, ".gitignore");
    writeFileSync(file, "node_modules/\n");
    chmodSync(file, 0o444);
    try {
      const res = tryEnsureIgnores(dir, true);
      assert.equal(res.ok, false);
      assert.ok(!res.ok && res.reason.includes(file) && res.reason.includes("EACCES"));
      assert.deepEqual(!res.ok && res.rules, [
        ".xenomoon/",
        ".claude/projects/",
        "/tools/",
        "/library",
        "/x-shared-assets",
        "/transcripts/",
      ]);
      assert.equal(readFileSync(file, "utf8"), "node_modules/\n");
    } finally {
      chmodSync(file, 0o644);
    }
  });
});

test("tryEnsureIgnores on a normal dir reports ok with the two rules added", () => {
  withTmp((dir) => {
    assert.deepEqual(tryEnsureIgnores(dir, false), { ok: true, added: 2 });
  });
});

test("ensureLogDir refuses a project path that is a file: nothing created under it", () => {
  withTmp((dir) => {
    const file = path.join(dir, "not-a-dir");
    writeFileSync(file, "");
    const res = ensureLogDir(file);
    assert.deepEqual(res, {
      created: false,
      dir: path.join(file, ".xenomoon", "logs"),
      reason: "not a directory",
    });
    assert.equal(existsSync(path.join(file, ".xenomoon")), false);
  });
});

test("ensureLogDir follows a symlinked project dir and creates the log dir", () => {
  withTmp((dir) => {
    const real = path.join(dir, "real");
    mkdirSync(real);
    const link = path.join(dir, "link");
    symlinkSync(real, link);
    assert.equal(ensureLogDir(link).created, true);
    assert.ok(statSync(path.join(real, ".xenomoon", "logs")).isDirectory());
  });
});

/** @param {string} dir */
const prettierIgnore = (dir) => path.join(dir, ".prettierignore");

test("ensurePrettierIgnore appends docs/library/ to an existing .prettierignore, other lines unchanged", () => {
  withTmp((dir) => {
    writeFileSync(prettierIgnore(dir), "dist\nbuild/\n");
    assert.equal(ensurePrettierIgnore(dir), true);
    assert.equal(
      readFileSync(prettierIgnore(dir), "utf8"),
      "dist\nbuild/\n# Library records are written by a tool, not formatted\ndocs/library/\n",
    );
  });
});

test("ensurePrettierIgnore creates .prettierignore when prettier is only a devDependency", () => {
  withTmp((dir) => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ devDependencies: { prettier: "3.0.0" } }),
    );
    ensurePrettierIgnore(dir);
    assert.equal(readFileSync(prettierIgnore(dir), "utf8"), "docs/library/\n");
  });
});

test("ensurePrettierIgnore writes no file in a project without Prettier", () => {
  withTmp((dir) => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ devDependencies: { eslint: "9.0.0" } }),
    );
    assert.equal(ensurePrettierIgnore(dir), false);
    assert.equal(existsSync(prettierIgnore(dir)), false);
  });
});

test("ensurePrettierIgnore is idempotent: a second run changes nothing", () => {
  withTmp((dir) => {
    writeFileSync(path.join(dir, ".prettierrc"), "{}\n");
    writeFileSync(prettierIgnore(dir), "dist\n");
    ensurePrettierIgnore(dir);
    const before = readFileSync(prettierIgnore(dir), "utf8");
    assert.equal(ensurePrettierIgnore(dir), false);
    assert.equal(readFileSync(prettierIgnore(dir), "utf8"), before);
  });
});
