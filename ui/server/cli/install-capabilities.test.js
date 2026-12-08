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
