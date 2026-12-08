// project-domain — one framework copy, a domain per project: the projects-entry `domain` decides,
// the descriptor comes from domains/<name>/domain.json, a disagreeing project lock is refused.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { frameworkPluginDir, resolveProjectDomain } from "./project-domain.js";
import { writeProjectLock } from "./domain-resolver.js";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "project-domain-test-")));
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** A pack's minimal valid domain.json. @param {string} engine @param {Record<string, unknown>} [extra] */
const pack = (engine, extra = {}) => ({
  engine: { name: engine, projectFile: "package.json" },
  inventory: { scenes: [], scripts: [".js"] },
  plugin: "plugin",
  orchestrator: "orchestrator.md",
  ...extra,
});

/** A temp framework with packs alpha + beta (+ `packs`), a project folder, and `cfg` as its
 * .xenomoon.json (a function of the project dir). @param {string} id
 * @param {(project: string) => Record<string, unknown>} cfg
 * @param {Record<string, Record<string, unknown>>} [packs] */
function fixture(id, cfg, packs = {}) {
  const fw = path.join(tmp, id, "fw");
  const project = path.join(tmp, id, "proj");
  fs.mkdirSync(project, { recursive: true });
  const all = { alpha: pack("alpha-engine"), beta: pack("beta-engine"), ...packs };
  for (const [name, json] of Object.entries(all)) {
    fs.mkdirSync(path.join(fw, "domains", name), { recursive: true });
    fs.writeFileSync(path.join(fw, "domains", name, "domain.json"), JSON.stringify(json));
  }
  fs.writeFileSync(path.join(fw, ".xenomoon.json"), JSON.stringify(cfg(project)));
  return { fw, project };
}

const NO_ENV = /** @type {NodeJS.ProcessEnv} */ ({});

test("the projects-entry domain wins over env and the root domain, and the baked descriptor is not read", () => {
  const { fw, project } = fixture("entry", (p) => ({
    domain: "alpha",
    domainDescriptor: { name: "alpha", engine: { name: "baked", projectFile: "x" } },
    projects: { other: { dir: "/nowhere" }, mine: { dir: p, domain: "beta" } },
  }));
  const got = resolveProjectDomain({
    frameworkDir: fw,
    projectDir: project,
    env: { XENOMOON_DOMAIN: "alpha" },
  });
  assert.equal(got.name, "beta");
  assert.equal(got.descriptor.engine.name, "beta-engine");
  assert.equal(got.frameworkPluginDir, path.join(fw, "plugin"));
  assert.equal(got.domainPluginDir, path.join(fw, "domains", "beta", "plugin"));
});

test("the entry is found through another spelling of the same folder (real paths compared)", () => {
  const { fw, project } = fixture("alias", (p) => ({
    domain: "alpha",
    projects: { mine: { dir: p, domain: "beta" } },
  }));
  const link = path.join(tmp, "alias", "link");
  fs.symlinkSync(project, link);
  const got = resolveProjectDomain({ frameworkDir: fw, projectDir: link + path.sep, env: NO_ENV });
  assert.equal(got.name, "beta");
});

test("with no entry domain the old order holds: lock, then XENOMOON_DOMAIN, then the root domain", () => {
  const { fw, project } = fixture("fallback", (p) => ({
    domain: "alpha",
    projects: { mine: { dir: p } },
  }));
  const args = { frameworkDir: fw, projectDir: project };
  assert.equal(resolveProjectDomain({ ...args, env: NO_ENV }).name, "alpha");
  assert.equal(resolveProjectDomain({ ...args, env: { XENOMOON_DOMAIN: "beta" } }).name, "beta");
  writeProjectLock(project, "beta");
  assert.equal(resolveProjectDomain({ ...args, env: { XENOMOON_DOMAIN: "beta" } }).name, "beta");
});

test("a project lock that disagrees with the entry domain is refused, naming both", () => {
  const { fw, project } = fixture("mismatch", (p) => ({
    projects: { mine: { dir: p, domain: "beta" } },
  }));
  writeProjectLock(project, "alpha");
  assert.throws(
    () => resolveProjectDomain({ frameworkDir: fw, projectDir: project, env: NO_ENV }),
    /domain mismatch: this project is locked to "alpha" but "beta" was requested/,
  );
});

test("an entry naming a renamed pack resolves to the pack's current folder", () => {
  const { fw, project } = fixture(
    "renamed",
    (p) => ({ projects: { mine: { dir: p, domain: "gamma" } } }),
    { delta: pack("delta-engine", { formerNames: ["gamma"] }) },
  );
  const got = resolveProjectDomain({ frameworkDir: fw, projectDir: project, env: NO_ENV });
  assert.equal(got.name, "delta");
  assert.equal(got.descriptor.engine.name, "delta-engine");
  assert.equal(got.domainPluginDir, path.join(fw, "domains", "delta", "plugin"));
});

test("frameworkPluginDir is <framework>/plugin", () => {
  assert.equal(frameworkPluginDir("/fw"), path.join("/fw", "plugin"));
});
