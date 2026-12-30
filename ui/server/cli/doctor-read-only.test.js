// The real entry points of the health check with --read-only (#343): `node doctor.js` and the
// `xenomoon doctor` path run in a temp tree (a copy of this framework as the install, a temp
// project, a temp HOME and install list) with every outside program faked on PATH (gh, codex, npm)
// and nothing else on it. The tree is the same after a read-only run; a broken install list is
// repaired only without the option; a misspelt option stops before anything runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"; // prettier-ignore
import path from "node:path";
import { fileURLToPath } from "node:url";
import { testTempDir } from "../../lib/test-temp-dir.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Copy what an install runs (no tests, no build output, no recorded paths). @param {string} to */
function copyFramework(to) {
  const keep = (/** @type {string} */ src) =>
    !/(?:^|\/)(?:node_modules|dist|\.git)(?:\/|$)|\.test\.jsx?$|\.generated$/.test(src);
  for (const dir of ["ui", "plugin", "domains"]) cpSync(path.join(REPO, dir), path.join(to, dir), { recursive: true, filter: keep }); // prettier-ignore
  cpSync(path.join(REPO, "package.json"), path.join(to, "package.json"));
  symlinkSync(path.join(REPO, "node_modules"), path.join(to, "node_modules"));
}

/** @param {string} file @param {string} text */
function script(file, text) {
  writeFileSync(file, `#!/bin/sh\n${text}\n`);
  chmodSync(file, 0o755);
}

/** Every path under `root` (the linked node_modules left out) with its size and time.
 * @param {string} root */
function snapshot(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .map((e) => path.join(e.parentPath, e.name))
    .filter((p) => !p.includes(`${path.sep}node_modules`))
    .map((p) => `${p} ${lstatSync(p).size} ${lstatSync(p).mtimeMs}`)
    .sort();
}

/** A temp install with one project, Codex switched on, and an install list that names an
 * install that is gone (a read repairs it by rewriting the file). */
function setup() {
  const root = testTempDir("dr-entry-");
  const install = path.join(root, "fw");
  const project = path.join(root, "alpha-app");
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const registry = path.join(home, ".xenomoon", "installs.json");
  for (const d of [install, project, bin, path.dirname(registry)])
    mkdirSync(d, { recursive: true });
  copyFramework(install);
  writeFileSync(path.join(project, "package.json"), JSON.stringify({ name: "alpha-app" }));
  writeFileSync(path.join(install, ".xenomoon.json"), JSON.stringify({ projects: { "alpha-app": { dir: project, port: 4999 } }, codex: { enabled: true } })); // prettier-ignore
  writeFileSync(registry, JSON.stringify({ version: 1, installs: { [install]: null, [path.join(root, "gone")]: null } })); // prettier-ignore
  script(path.join(bin, "gh"), `echo '{"hosts":{"github.com":[{"state":"success","active":true,"login":"acme"}]}}'`); // prettier-ignore
  script(path.join(bin, "codex"), `case "$1" in --version) echo "codex-cli 1.0.0";; login) echo "Logged in using ChatGPT";; esac`); // prettier-ignore
  // `npm run doctor -- <args>` as xenomoon.js calls it: the install's own doctor.js.
  script(path.join(bin, "npm"), `shift 3\nexec "${process.execPath}" "$PWD/ui/server/cli/doctor.js" "$@"`); // prettier-ignore
  const env = { PATH: bin, HOME: home, XENOMOON_REGISTRY: registry, XENOMOON_DOMAIN: "webapp" };
  return { root, install, project, registry, env };
}

/** @param {ReturnType<typeof setup>} t @param {string[]} args @param {string} cwd */
const run = (t, args, cwd) =>
  spawnSync(process.execPath, args, { cwd, env: t.env, encoding: "utf8", timeout: 60_000 });

test("--read-only through doctor.js and through `xenomoon doctor`: the tree is the same after; without it the install list is repaired", () => {
  const t = setup();
  const list = readFileSync(t.registry, "utf8");
  const before = snapshot(t.root);
  const doctor = path.join(t.install, "ui", "server", "cli", "doctor.js");
  const direct = run(t, [doctor, "--read-only", t.project], t.root);
  assert.match(direct.stdout, /read-only run: nothing is written/, direct.stderr);
  assert.match(direct.stdout, /Codex/, "Codex is checked, so its saved cost basis is in play");
  assert.deepEqual(snapshot(t.root), before);
  const cli = run(t, [path.join(t.install, "ui", "server", "cli", "xenomoon.js"), "doctor", "--read-only=true"], t.project); // prettier-ignore
  assert.match(cli.stdout, /read-only run: nothing is written/, cli.stderr);
  assert.deepEqual(snapshot(t.root), before);
  assert.equal(readFileSync(t.registry, "utf8"), list, "the broken install list is not repaired");
  for (const bad of ["--read-only=false", "--readonly"]) {
    const refused = run(t, [path.join(t.install, "ui", "server", "cli", "xenomoon.js"), "doctor", bad], t.project); // prettier-ignore
    assert.equal(refused.status, 2, bad);
    assert.match(refused.stderr, /write --read-only/);
    const refusedDirect = run(t, [doctor, bad, t.project], t.root);
    assert.equal(refusedDirect.status, 2, bad);
  }
  assert.deepEqual(snapshot(t.root), before);
  run(t, [doctor, t.project], t.root);
  assert.doesNotMatch(
    readFileSync(t.registry, "utf8"),
    /gone/,
    "without the option it is repaired",
  );
});
