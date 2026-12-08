// How the `builders` audience token resolves — and, more importantly, whether the answer is
// DECIDABLE. The distinction is a safety property of the skill-scope gate: "no domain answered"
// must be tolerated (a clean clone is a legitimate state) while "a domain answered, and its answer
// is none" must still be enforced. Conflating them once turned CI red on every push, and the
// obvious fix for that would have let a zero-builder pack ship agents preloading skills outside
// their audience with the gate reporting green.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveBuilders } from "./skill-registry.js";

/** A loadable domain.json with `extra` fields. @param {Record<string, unknown>} extra */
const loadable = (extra) => ({
  engine: { name: "node", projectFile: "package.json" },
  inventory: { scenes: [], scripts: [".js"] },
  plugin: "plugin",
  orchestrator: "orchestrator.md",
  ...extra,
});

/** A throwaway framework root with a project folder `proj`. `config` (a function of the project
 * dir) becomes `.xenomoon.json`. @param {{ config?: (project: string) => unknown, packs?: Record<string, unknown> }} shape */
function fixture(shape) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "xm-builders-")));
  const project = path.join(root, "proj");
  mkdirSync(project);
  if (shape.config !== undefined) {
    writeFileSync(path.join(root, ".xenomoon.json"), JSON.stringify(shape.config(project)));
  }
  for (const [name, domain] of Object.entries(shape.packs ?? {})) {
    mkdirSync(path.join(root, "domains", name), { recursive: true });
    writeFileSync(path.join(root, "domains", name, "domain.json"), JSON.stringify(domain));
  }
  return root;
}

/** A config binding the project to `domain` through its `projects` entry.
 * @param {string} domain @returns {(project: string) => unknown} */
const boundTo = (domain) => (project) => ({
  projectDir: project,
  projects: { mine: { dir: project, domain } },
});

test("the project's entry domain wins over env, and names the cohort", () => {
  const root = fixture({
    config: boundTo("web"),
    packs: { web: loadable({ builders: ["developer"] }), other: loadable({ builders: [] }) },
  });
  assert.deepEqual(resolveBuilders(root, { XENOMOON_DOMAIN: "other" }), {
    builders: ["developer"],
    source: "project",
  });
});

test("a project domain with an EMPTY cohort is an answer, not an absence — the gate must still enforce", () => {
  const root = fixture({ config: boundTo("web"), packs: { web: loadable({ builders: [] }) } });
  assert.deepEqual(resolveBuilders(root, {}), { builders: [], source: "project" });
});

test("env GAME_DIR names the project when the config names none", () => {
  const root = fixture({
    config: (project) => ({ projects: { mine: { dir: project, domain: "web" } } }),
    packs: { web: loadable({ builders: ["developer"] }) },
  });
  assert.deepEqual(resolveBuilders(root, { GAME_DIR: path.join(root, "proj") }), {
    builders: ["developer"],
    source: "project",
  });
});

test("a projects entry naming a pack that cannot be loaded is invalid, never unbound", () => {
  const root = fixture({ config: boundTo("nope"), packs: { web: loadable({ builders: [] }) } });
  assert.deepEqual(resolveBuilders(root, {}), { builders: [], source: "invalid" });
});

test("the baked domainDescriptor is not read", () => {
  const root = fixture({ config: () => ({ domainDescriptor: { builders: ["baked"] } }) });
  assert.deepEqual(resolveBuilders(root, {}), { builders: [], source: "unbound" });
});

test("no binding falls back to the domain the environment names (how CI runs the gate)", () => {
  const root = fixture({ packs: { web: { builders: ["developer"] } } });
  assert.deepEqual(resolveBuilders(root, { XENOMOON_DOMAIN: "web" }), {
    builders: ["developer"],
    source: "env",
  });
});

test("a pack that declares an empty cohort has also answered", () => {
  const root = fixture({ packs: { web: { builders: [] } } });
  assert.deepEqual(resolveBuilders(root, { XENOMOON_DOMAIN: "web" }), {
    builders: [],
    source: "env",
  });
});

test("a bare trunk with no binding and no env is UNBOUND — nobody answered", () => {
  assert.deepEqual(resolveBuilders(fixture({}), {}), { builders: [], source: "unbound" });
});

test("an EXPLICIT env name that matches no pack is invalid, never tolerated as unbound", () => {
  const root = fixture({ packs: { web: { builders: ["developer"] } } });
  assert.deepEqual(resolveBuilders(root, { XENOMOON_DOMAIN: "nope" }), {
    builders: [],
    source: "invalid",
  });
});

test("an env name is never used as a path escape", () => {
  const root = fixture({ packs: { web: { builders: ["developer"] } } });
  for (const hostile of ["../web", "web/../web", "/etc", "..", "we b"]) {
    assert.equal(
      resolveBuilders(root, { XENOMOON_DOMAIN: hostile }).source,
      "invalid",
      `rejected: ${hostile}`,
    );
  }
});

test("non-string entries are dropped rather than trusted into an audience", () => {
  const root = fixture({
    config: boundTo("web"),
    packs: { web: loadable({ builders: ["developer", 7, null, "tester"] }) },
  });
  assert.deepEqual(resolveBuilders(root, {}).builders, ["developer", "tester"]);
});

test("a .xenomoon.json that exists but cannot be parsed is invalid, not absent", () => {
  const root = mkdtempSync(path.join(tmpdir(), "xm-builders-"));
  writeFileSync(path.join(root, ".xenomoon.json"), "{ not json");
  assert.deepEqual(resolveBuilders(root, {}), { builders: [], source: "invalid" });
});

test("an env-NAMED pack that exists but cannot be parsed is invalid, not unbound", () => {
  const root = mkdtempSync(path.join(tmpdir(), "xm-builders-"));
  mkdirSync(path.join(root, "domains", "web"), { recursive: true });
  writeFileSync(path.join(root, "domains", "web", "domain.json"), "{ broken");
  assert.deepEqual(resolveBuilders(root, { XENOMOON_DOMAIN: "web" }), {
    builders: [],
    source: "invalid",
  });
});

test("a FORMER domain name resolves to the pack that renamed itself", () => {
  const root = fixture({
    packs: { expoapp: { formerNames: ["expo"], builders: ["developer"] } },
  });
  assert.deepEqual(resolveBuilders(root, { XENOMOON_DOMAIN: "expo" }), {
    builders: ["developer"],
    source: "env",
  });
});

test("two packs claiming one former name is ambiguous, never a coin flip", () => {
  const root = fixture({
    packs: {
      a: { formerNames: ["old"], builders: ["dev-a"] },
      b: { formerNames: ["old"], builders: ["dev-b"] },
    },
  });
  assert.deepEqual(resolveBuilders(root, { XENOMOON_DOMAIN: "old" }), {
    builders: [],
    source: "invalid",
  });
});

test("a live directory ALSO claimed as a former name is a conflict, as the real resolver says", () => {
  // domain-resolver.js throws here: while both exist a clone keeps loading the OLD pack, then
  // silently switches the day that directory is deleted. This gate must not pass what it refuses.
  const root = fixture({
    packs: { web: { builders: ["direct"] }, other: { formerNames: ["web"], builders: ["former"] } },
  });
  assert.equal(resolveBuilders(root, { XENOMOON_DOMAIN: "web" }).source, "invalid");
});

test("a named pack with no builders key has still answered — no cohort, decidably", () => {
  const root = fixture({ packs: { web: { engine: { name: "node" } } } });
  assert.deepEqual(resolveBuilders(root, { XENOMOON_DOMAIN: "web" }), {
    builders: [],
    source: "env",
  });
});

test("a server started with only a path argument gets that project's builders (#146)", () => {
  const root = fixture({
    config: (project) => ({ projects: { mine: { dir: project, domain: "web" } } }),
    packs: { web: loadable({ builders: ["developer"] }) },
  });
  const project = path.join(root, "proj");
  assert.deepEqual(resolveBuilders(root, {}, { argv: [project], cwd: "/" }), {
    builders: ["developer"],
    source: "project",
  });
  assert.deepEqual(resolveBuilders(root, {}, { argv: ["--allow=x", "proj"], cwd: root }), {
    builders: ["developer"],
    source: "project",
  });
});
