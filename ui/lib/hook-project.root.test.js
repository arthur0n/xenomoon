// The framework root the hooks import through (#146): plugin/hooks/project-policy.mjs uses the
// recorded root (framework-root.generated) only while it holds ui/lib/project-settings.js, else the
// copy the hook runs from. A renamed framework folder left a dead recorded path, and the Bash gate
// refused every `gh` command naming `issue` or `api` because it could not load its classifier.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const FRAMEWORK = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SRC_HOOKS = path.join(FRAMEWORK, "plugin", "hooks");

// <tmp>/copy/plugin/hooks holds the two hooks; <tmp>/copy/ui is the repo's ui/, so the copy's
// in-place root is a working framework that is NOT the recorded one.
// Real path: Node resolves the module URL through /var → /private/var on macOS.
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "hook-root-")));
const copy = path.join(tmp, "copy");
const hooks = path.join(copy, "plugin", "hooks");
mkdirSync(hooks, { recursive: true });
symlinkSync(path.join(FRAMEWORK, "ui"), path.join(copy, "ui"), "dir");
for (const f of ["project-policy.mjs", "consequential-gate.mjs"])
  copyFileSync(path.join(SRC_HOOKS, f), path.join(hooks, f));
after(() => {
  rmSync(tmp, { recursive: true, force: true });
});

const STALE = path.join(tmp, "renamed-away");
let fresh = 0;
/** FRAMEWORK_DIR of a fresh load of the copied helper with `recorded` in framework-root.generated.
 * @param {string} recorded @returns {Promise<string>} */
async function rootFor(recorded) {
  writeFileSync(path.join(hooks, "framework-root.generated"), `${recorded}\n`);
  const url = `${pathToFileURL(path.join(hooks, "project-policy.mjs")).href}?v=${++fresh}`;
  return import(url).then((/** @type {{ FRAMEWORK_DIR: string }} */ m) => m.FRAMEWORK_DIR);
}

test("project-policy: a recorded root that no longer exists falls back to the in-place root", async () => {
  assert.equal(await rootFor(STALE), path.join(hooks, "..", ".."));
});

test("project-policy: a recorded folder without ui/lib/project-settings.js falls back too", async () => {
  assert.equal(await rootFor(tmp), path.join(hooks, "..", ".."));
});

test("project-policy: a recorded root holding the framework is still the one used", async () => {
  assert.equal(await rootFor(FRAMEWORK), FRAMEWORK);
});

/** Like rootFor, but writes `raw` as the whole file, from the framework folder as working
 * directory: an empty recorded root joins to the relative `ui/lib/project-settings.js`, which
 * exists there, so only the `recorded &&` guard keeps it from being taken.
 * @param {string} raw @returns {Promise<string>} */
async function rootForRaw(raw) {
  writeFileSync(path.join(hooks, "framework-root.generated"), raw);
  const url = `${pathToFileURL(path.join(hooks, "project-policy.mjs")).href}?v=${++fresh}`;
  const before = process.cwd();
  process.chdir(FRAMEWORK);
  try {
    return await import(url).then((/** @type {{ FRAMEWORK_DIR: string }} */ m) => m.FRAMEWORK_DIR);
  } finally {
    process.chdir(before);
  }
}

test("project-policy: an empty framework-root.generated falls back to the in-place root", async () => {
  assert.equal(await rootForRaw(""), path.join(hooks, "..", ".."));
});

test("project-policy: a whitespace-only framework-root.generated falls back too", async () => {
  assert.equal(await rootForRaw("  \t \n"), path.join(hooks, "..", ".."));
});

test("project-policy: a relative recorded root (`.`) falls back even where it resolves against the cwd", async () => {
  assert.equal(await rootForRaw(".\n"), path.join(hooks, "..", ".."));
});

test("gate: with a stale recorded root, `gh issue list` loads the classifier and is not refused", () => {
  writeFileSync(path.join(hooks, "framework-root.generated"), `${STALE}\n`);
  const r = spawnSync("node", [path.join(hooks, "consequential-gate.mjs")], {
    input: JSON.stringify({ tool_input: { command: "gh issue list" }, cwd: tmp }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: path.join(copy, "plugin") },
  });
  assert.equal(r.status, 0);
  assert.doesNotMatch(r.stdout, /could not be loaded|"deny"/);
});
