// The only child of a workspace (#140): exactly one repo in the manifest, else null; codeChild
// gives the child a path is in, else (at the parent) that only child.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadWorkspace, onlyChild, codeChild } from "./workspace.js";
import { testTempDir } from "./test-temp-dir.js";

const API = { name: "acme-api", path: "acme-api", remote: "git@github.com:acme-co/acme-api.git" };
const WEB = { name: "acme-web", path: "acme-web", remote: "git@github.com:acme-co/acme-web.git" };

/** A workspace root listing `repos`, each folder made. @param {object[]} repos */
function ws(repos) {
  const root = testTempDir("ws-only-");
  mkdirSync(path.join(root, ".xenomoon"));
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  for (const r of /** @type {{ path: string }[]} */ (repos)) mkdirSync(path.join(root, r.path));
  const loaded = loadWorkspace(root);
  assert.ok(loaded);
  return { root, ws: loaded };
}

test("onlyChild: the repo when the manifest lists one; null for two", () => {
  const one = ws([API]);
  const two = ws([API, WEB]);
  assert.equal(onlyChild(one.ws)?.dir, path.join(one.root, "acme-api"));
  assert.equal(onlyChild(two.ws), null);
});

test("codeChild: the child a path is in; at the parent the only child, or null with two", () => {
  const one = ws([API]);
  const two = ws([API, WEB]);
  assert.equal(codeChild(one.ws, one.root)?.name, "acme-api");
  assert.equal(codeChild(two.ws, two.root), null);
  assert.equal(codeChild(two.ws, path.join(two.root, "acme-web"))?.name, "acme-web");
});
