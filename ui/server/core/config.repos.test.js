// #198: PROJECT_FOUND is also true at a workspace parent (a valid .xenomoon/workspace.json), with no
// package.json; the other cases are unchanged. config.js resolves PROJECT_DIR from argv at import,
// so each case runs in a child process with a temp folder as its argv.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CONFIG = path.join(path.dirname(fileURLToPath(import.meta.url)), "config.js");
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-config-repos-")));
test.after(() => {
  rmSync(root, { recursive: true, force: true });
});

/** PROJECT_FOUND of config.js imported with `dir` as the project (webapp domain).
 * @param {string} dir @returns {boolean} */
function foundAt(dir) {
  const script = "const c = await import(process.argv[1]); console.log(JSON.stringify(c.PROJECT_FOUND));"; // prettier-ignore
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script, CONFIG, dir], {
    env: { ...process.env, XENOMOON_DOMAIN: "webapp", GAME_DIR: "" },
    encoding: "utf8",
  });
  return out.trim().split("\n").at(-1) === "true";
}

/** A new folder under the temp root. @param {string} name */
const folder = (name) => {
  const dir = path.join(root, name);
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  return dir;
};

test("PROJECT_FOUND: a workspace parent with no package.json is found; package.json still is; an empty or broken one is not", () => {
  const parent = folder("parent");
  const manifest = { version: 1, repos: [{ name: "alpha-app", path: "alpha-app", remote: "git@github.com:o/alpha-app.git" }, { name: "alpha-site", path: "alpha-site", remote: "git@github.com:o/alpha-site.git" }] }; // prettier-ignore
  writeFileSync(path.join(parent, ".xenomoon", "workspace.json"), JSON.stringify(manifest));
  assert.equal(foundAt(parent), true);
  const pkg = folder("pkg");
  writeFileSync(path.join(pkg, "package.json"), "{}");
  assert.equal(foundAt(pkg), true);
  assert.equal(foundAt(folder("empty")), false);
  const broken = folder("broken");
  writeFileSync(path.join(broken, ".xenomoon", "workspace.json"), "{ not json");
  assert.equal(foundAt(broken), false);
});
