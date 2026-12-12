// doctor.js as a process (#169): with no project named it refuses before anything loads config,
// also with no domain bound. Runs in an isolated temp install: the entry and the modules it loads
// are copied, the checks module is a stub that announces itself, the projects map is the fixture's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url)); // ui/server/cli

test("no project named, no GAME_DIR, no domain: exit 1, the refusal, the names, no checks", (t) => {
  const install = mkdtempSync(path.join(tmpdir(), "xeno-doctor-"));
  t.after(() => {
    rmSync(install, { recursive: true, force: true });
  });
  const cli = path.join(install, "ui", "server", "cli");
  const lib = path.join(install, "ui", "lib");
  mkdirSync(cli, { recursive: true });
  mkdirSync(lib, { recursive: true });
  for (const f of ["doctor.js", "doctor-target.js", "profiles.js"])
    copyFileSync(path.join(here, f), path.join(cli, f));
  for (const f of ["json.js", "port.js"])
    copyFileSync(path.join(here, "..", "..", "lib", f), path.join(lib, f));
  writeFileSync(path.join(cli, "doctor-checks.js"), 'console.log("CHECKS RAN");\n');
  writeFileSync(
    path.join(install, ".xenomoon.json"),
    JSON.stringify({ projects: { shop: { dir: "/w/shop" }, blog: { dir: "/w/blog" } } }),
  );
  const env = { ...process.env };
  delete env.GAME_DIR;
  delete env.XENOMOON_DOMAIN;
  const r = spawnSync("node", [path.join(cli, "doctor.js")], {
    cwd: install,
    env,
    encoding: "utf8",
  });
  assert.equal(r.status, 1, `exit 1 expected; stdout: ${r.stdout} stderr: ${r.stderr}`);
  assert.match(r.stderr, /^doctor: no project named — nothing was checked\.$/m);
  assert.match(r.stderr, /^ {2}projects: blog, shop$/m);
  assert.match(
    r.stderr,
    /npm run doctor -- --project=<name>, or npm run doctor -- <project folder>/,
  );
  assert.doesNotMatch(r.stdout + r.stderr, /doctor: checking|CHECKS RAN/);
});
