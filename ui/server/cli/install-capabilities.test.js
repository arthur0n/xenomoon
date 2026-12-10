// install-capabilities (#146): the install copies nothing from a pack into plugin/ and bakes no
// descriptor; it writes the framework-level outputs and migrates an old copy. Each test runs on a
// temp framework dir; the real plugin/ is never touched.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installCapabilities, migrationLine } from "./install-capabilities.js";
import { parseJSON } from "../../lib/json.js";
import { isInstallOutput } from "../core/install-output.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CORE_REC = fs.readFileSync(
  path.join(REPO, "plugin/library/sources/framework-sources.md"),
  "utf8",
);
const PACK_REC = fs.readFileSync(
  path.join(REPO, "domains/webapp/plugin/library/sources/skill-sources.md"),
  "utf8",
);
const SKILL = "---\nname: t-skill\ndescription: a pack skill\n---\nbody\n";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "install-capabilities-test-"));
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** A temp framework with CORE `sources` and pack "t" shipping a skill, a record, a hook script,
 * a hooks.json and an orchestrator. @param {string} name @param {Record<string, string>} [extra] */
function framework(name, extra = {}) {
  const dir = path.join(tmp, name);
  /** @type {Record<string, string>} */
  const files = {
    "plugin/hooks/hooks.json": '{"hooks": {}}\n',
    "plugin/library/sources/index.md": "# sources — index\n\nCORE header line.\n",
    "plugin/library/sources/framework-sources.md": CORE_REC,
    "domains/t/plugin/skills/t-skill/SKILL.md": SKILL,
    "domains/t/plugin/library/sources/skill-sources.md": PACK_REC,
    "domains/t/plugin/hooks/pack.sh": "exit 0\n",
    "domains/t/plugin/hooks/hooks.json": '{"hooks": {"Stop": [{"hooks": []}]}}\n',
    "domains/t/orchestrator.md": "# t\n",
    "domains/t/domain.json": JSON.stringify({
      engine: { name: "node", projectFile: "package.json" },
      inventory: { scenes: [], scripts: [".js"] },
      plugin: "domains/t/plugin",
      orchestrator: "domains/t/orchestrator.md",
    }),
    ...extra,
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

/** @param {string} dir @param {string} rel */
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), "utf8");

test("an install copies no pack file into plugin/ and bakes no descriptor", () => {
  const dir = framework("fresh", { ".xenomoon.json": '{"port": 4100}\n' });
  const r = installCapabilities(dir, "t");
  for (const rel of [
    "plugin/skills/t-skill",
    "plugin/library/sources/skill-sources.md",
    "plugin/hooks/pack.sh",
    "plugin/orchestrator.md",
  ])
    assert.ok(!fs.existsSync(path.join(dir, rel)), `${rel} was copied`);
  assert.equal(read(dir, "plugin/hooks/hooks.json"), '{"hooks": {}}\n');
  assert.deepEqual(parseJSON(read(dir, ".xenomoon.json")), { port: 4100 });
  assert.equal(r.migration.nothingToDo, true);
  assert.match(migrationLine(r.migration), /nothing to migrate/);
});

test("the generated files are written and declared; CORE's kind index is not", () => {
  const dir = framework("manifest");
  installCapabilities(dir);
  const plugin = path.join(dir, "plugin");
  assert.equal(read(dir, "plugin/hooks/framework-root.generated"), `${dir}\n`);
  for (const g of ["framework-root.generated", "issuekit-path.generated"])
    assert.ok(isInstallOutput(plugin, path.join(plugin, "hooks", g)), g);
  assert.equal(isInstallOutput(plugin, path.join(plugin, "library/sources/index.md")), false);
  assert.doesNotMatch(read(dir, "plugin/.gitignore"), /pack install wrote/);
});

test("an unknown domain is refused before any write", () => {
  const dir = framework("unknown");
  assert.throws(() => installCapabilities(dir, "nope"));
  assert.ok(!fs.existsSync(path.join(dir, "plugin/.gitignore")));
});

test("an empty .xenomoon.json refuses the install by name, before any generated file", () => {
  const dir = framework("empty-config", { ".xenomoon.json": "" });
  assert.throws(() => installCapabilities(dir, "t"), /\.xenomoon\.json/);
  assert.equal(fs.statSync(path.join(dir, ".xenomoon.json")).size, 0);
  for (const g of ["framework-root.generated", "issuekit-path.generated"])
    assert.ok(!fs.existsSync(path.join(dir, "plugin/hooks", g)), `${g} was written`);
});

test("an old copied tree is migrated: the copy goes, the domain moves onto the project", () => {
  const dir = framework("old", {
    "plugin/skills/t-skill/SKILL.md": SKILL,
    "plugin/.gitignore":
      "# Files the 't' pack install wrote into this tree.\n/skills/t-skill/SKILL.md\n",
    ".xenomoon.json": JSON.stringify({
      domain: "t",
      domainDescriptor: { name: "t" },
      projects: { a: { dir: "/a" } },
    }),
  });
  const r = installCapabilities(dir);
  assert.ok(!fs.existsSync(path.join(dir, "plugin/skills/t-skill/SKILL.md")));
  assert.deepEqual(r.migration.removed, ["skills/t-skill/SKILL.md"]);
  assert.deepEqual(parseJSON(read(dir, ".xenomoon.json")), {
    projects: { a: { dir: "/a", domain: "t" } },
  });
  assert.match(migrationLine(r.migration), /migrated the old "t" pack copy.*1 removed/);
  assert.equal(installCapabilities(dir).migration.nothingToDo, true);
});

// OKF v0.3 (#76): an install's own v0.2 records are moved before the strict check.
/** CORE_REC / PACK_REC with a v0.2 `audience:` key. @param {string} text */
const v02 = (text) => text.replace(/^type: (.*)$/m, "type: $1\naudience: client");
const V02_LIBS = {
  "plugin/library/sources/framework-sources.md": v02(CORE_REC),
  "domains/t/plugin/library/sources/skill-sources.md": v02(PACK_REC),
};

test("v0.2 records in the framework and a domain library are moved to v0.3, one line per root", () => {
  const dir = framework("v02", V02_LIBS);
  const r = installCapabilities(dir);
  assert.deepEqual(r.library, [
    "install-capabilities: plugin/library moved to OKF v0.3 — 1 file(s) changed.",
    `install-capabilities: ${path.join("domains", "t", "plugin", "library")} moved to OKF v0.3 — 1 file(s) changed.`,
  ]);
  for (const rel of Object.keys(V02_LIBS)) {
    assert.doesNotMatch(read(dir, rel), /^audience:/m, rel);
    assert.match(read(dir, rel), /^x-xenomoon-audience: client$/m, rel);
  }
});

test("a second install changes no record and prints no library line", () => {
  const dir = framework("v02-again", V02_LIBS);
  installCapabilities(dir);
  const first = Object.keys(V02_LIBS).map((rel) => read(dir, rel));
  assert.deepEqual(installCapabilities(dir).library, []);
  assert.deepEqual(
    Object.keys(V02_LIBS).map((rel) => read(dir, rel)),
    first,
  );
});

test("a domain root with a problem is named with it, left untouched, and the install goes on", () => {
  const lost = v02(PACK_REC).replace(/^type: (.*)$/m, "type: $1\nsupersedes: [gone]");
  const dir = framework("v02-problem", {
    ...V02_LIBS,
    "domains/t/plugin/library/sources/skill-sources.md": lost,
  });
  const r = installCapabilities(dir);
  assert.equal(read(dir, "domains/t/plugin/library/sources/skill-sources.md"), lost);
  const [fwLine = "", pack = ""] = r.library;
  assert.match(fwLine, /^install-capabilities: plugin\/library moved/);
  assert.match(pack, /domains\/t\/plugin\/library not moved .* 1 problem\(s\)/);
  assert.match(pack, /\n {2}sources\/skill-sources\.md: supersedes `gone`/);
});

test("an install whose library is already v0.3 prints no library line", () => {
  assert.deepEqual(installCapabilities(framework("v03")).library, []);
});

test("a domain root whose migration throws is named with the error and the install goes on", () => {
  const dir = framework("v02-throws", V02_LIBS);
  const unreadable = path.join(dir, "domains/t/plugin/library/sources/skill-sources.md");
  fs.chmodSync(unreadable, 0o000);
  try {
    const r = installCapabilities(dir);
    const [fwLine = "", pack = ""] = r.library;
    assert.match(fwLine, /^install-capabilities: plugin\/library moved/);
    assert.match(pack, /domains\/t\/plugin\/library not moved .* 1 problem\(s\)/);
    assert.match(pack, /\n {2}.*EACCES/);
  } finally {
    fs.chmodSync(unreadable, 0o644);
  }
});
