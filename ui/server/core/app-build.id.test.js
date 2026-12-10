// The build id (#132): one hash of the build record, written beside it in dist/, handed to the Vite
// run, and read back by the server. The Vite run is a fake; app-build.test.js holds the real build.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureAppBuilt, appPaths, readBuildId, buildIdOf, buildInputs } from "./app-build.js";

/** @type {string[]} */
const roots = [];
afterEach(() => {
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

/** A repo root with a minimal ui/app/ and a lockfile. */
function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hub-build-id-"));
  roots.push(root);
  const app = path.join(root, "ui", "app");
  fs.mkdirSync(path.join(app, "src"), { recursive: true });
  fs.writeFileSync(path.join(app, "index.html"), "<div id=root></div>");
  fs.writeFileSync(path.join(app, "src", "main.jsx"), "export {};");
  fs.writeFileSync(path.join(app, "vite.config.js"), "export default {};");
  fs.writeFileSync(path.join(root, "package-lock.json"), "{}");
  return root;
}

/** Fake Vite: writes both pages and keeps the build id each run was given.
 * @param {string[]} ids */
const fakeVite =
  (ids) =>
  async (/** @type {{ outDir: string, buildId: string }} */ { outDir, buildId }) => {
    ids.push(buildId);
    fs.mkdirSync(outDir, { recursive: true });
    for (const name of ["index.html", "project.html"])
      fs.writeFileSync(path.join(outDir, name), "page");
    return { ok: true, output: "built" };
  };

const sha256 = (/** @type {Buffer} */ b) => createHash("sha256").update(b).digest("hex");

test("a build writes the sha256 of its record as the build id beside it, and the server reads it", async () => {
  const root = makeRoot();
  await ensureAppBuilt({ root, runVite: fakeVite([]) });
  const p = appPaths(root);
  const id = sha256(fs.readFileSync(p.recordFile));
  assert.equal(fs.readFileSync(p.buildIdFile, "utf8"), id);
  assert.equal(readBuildId(root), id);
  assert.equal(buildIdOf(buildInputs(root)), id);
});

test("the Vite run is handed the same build id that is written to dist/", async () => {
  const root = makeRoot();
  /** @type {string[]} */
  const ids = [];
  await ensureAppBuilt({ root, runVite: fakeVite(ids) });
  assert.deepEqual(ids, [readBuildId(root)]);
  assert.match(ids[0] ?? "", /^[0-9a-f]{64}$/);
});

test("a changed input gives the rebuilt page a new build id", async () => {
  const root = makeRoot();
  await ensureAppBuilt({ root, runVite: fakeVite([]) });
  const first = readBuildId(root);
  fs.writeFileSync(path.join(root, "ui", "app", "src", "main.jsx"), "export const x = 1;");
  await ensureAppBuilt({ root, runVite: fakeVite([]) });
  const second = readBuildId(root);
  assert.match(second ?? "", /^[0-9a-f]{64}$/);
  assert.notEqual(second, first);
});

test("the server reads null when there is no dist, no id file, or a damaged id", async () => {
  const root = makeRoot();
  assert.equal(readBuildId(root), null);
  await ensureAppBuilt({ root, runVite: fakeVite([]) });
  const { buildIdFile } = appPaths(root);
  fs.writeFileSync(buildIdFile, "not-an-id");
  assert.equal(readBuildId(root), null);
  fs.rmSync(buildIdFile);
  assert.equal(readBuildId(root), null);
});
