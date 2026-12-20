// check-install-paths (#73 row 8): a pack's `library/<kind>/index.md` is a sanctioned merge target,
// a tracked RECORD is still a collision. The script reads `git ls-files` of the framework it sits
// in, so each test copies it into a throwaway git repo (temp dir) and runs it there as a process;
// the real repo's index is never written.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./check-install-paths.js", import.meta.url));
const REPO = fileURLToPath(new URL("../../../", import.meta.url));
/** The script's own imports (the plugin-folder helpers and what they read), copied beside it. */
const MODULES = [
  "ui/server/core/project-domain.js",
  "ui/server/core/plugin-dirs.js",
  "ui/server/core/domain-resolver.js",
  "ui/server/cli/project-entry.js",
  "ui/server/cli/profiles.js",
  "ui/server/cli/install-registry.js",
  "ui/server/cli/port-pick.js",
  "ui/server/cli/validate-path.js",
  "ui/lib/json.js",
  "ui/lib/port.js",
  "ui/lib/install-config.js",
  "ui/lib/file-lock.js",
];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "check-install-paths-test-"));
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** Env without the caller's GIT_* (a hook run would point git at the real repo). */
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));

/** A committed temp framework holding `files` plus the script; returns the check's result.
 * `late` files are written AFTER the commit, so they stay untracked.
 * @param {string} name @param {Record<string, string>} files @param {Record<string, string>} [late] */
function run(name, files, late = {}) {
  const dir = path.join(tmp, name);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  const script = path.join(dir, "ui/server/cli/check-install-paths.js");
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.copyFileSync(SCRIPT, script);
  for (const rel of MODULES) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.copyFileSync(path.join(REPO, rel), path.join(dir, rel));
  }
  const git = (/** @type {string[]} */ ...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], {
      cwd: dir,
      env,
      stdio: "ignore",
    });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "--no-verify", "-m", "fixture");
  for (const [rel, text] of Object.entries(late)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  const r = spawnSync("node", [script], { encoding: "utf8", env });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test("a pack kind index over a tracked CORE kind index is sanctioned and counted", () => {
  const r = run("sanctioned", {
    "plugin/library/sources/index.md": "# sources\n",
    "domains/p/plugin/library/sources/index.md": "# sources\n",
  });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\(1 sanctioned merge target\(s\): plugin\/library\/sources\/index\.md\)/);
});

test("a pack record over a tracked CORE record still collides", () => {
  const r = run("record", {
    "plugin/library/sources/framework-sources.md": "core\n",
    "domains/p/plugin/library/sources/framework-sources.md": "pack\n",
  });
  assert.equal(r.code, 1);
  assert.match(r.err, /installs over TRACKED plugin\/library\/sources\/framework-sources\.md/);
});

test("an index.md nested deeper than library/<kind>/ still collides", () => {
  const r = run("nested", {
    "plugin/library/sources/sub/index.md": "core\n",
    "domains/p/plugin/library/sources/sub/index.md": "pack\n",
  });
  assert.equal(r.code, 1);
  assert.match(r.err, /installs over TRACKED plugin\/library\/sources\/sub\/index\.md/);
});

test("a pack file over an UNTRACKED, not-ignored plugin/ file collides and says UNTRACKED", () => {
  const r = run(
    "untracked",
    { "domains/p/plugin/skills/s/SKILL.md": "pack\n" },
    { "plugin/skills/s/SKILL.md": "core\n" },
  );
  assert.equal(r.code, 1);
  assert.match(r.err, /installs over UNTRACKED plugin\/skills\/s\/SKILL\.md/);
});

test("the same untracked plugin/ path matched by a .gitignore is install output, not CORE", () => {
  const r = run(
    "untracked-ignored",
    { "domains/p/plugin/skills/s/SKILL.md": "pack\n", ".gitignore": "plugin/skills/s/\n" },
    { "plugin/skills/s/SKILL.md": "installed\n" },
  );
  assert.equal(r.code, 0, r.err);
});

test("a pack whose plugin.json name differs from its folder is refused with the file and expected name", () => {
  const r = run("name-mismatch", {
    "domains/p/plugin/.claude-plugin/plugin.json": '{ "name": "xenomoon-p" }\n',
  });
  assert.equal(r.code, 1);
  assert.match(r.err, /domains\/p\/plugin\/\.claude-plugin\/plugin\.json/);
  assert.match(r.err, /name is "xenomoon-p", expected "p"/);
});

test("a pack whose plugin.json name is its folder name passes", () => {
  const r = run("name-match", {
    "domains/p/plugin/.claude-plugin/plugin.json": '{ "name": "p" }\n',
  });
  assert.equal(r.code, 0, r.err);
});
