// install-capabilities — the framework-level outputs of an install. Nothing is copied from a domain
// pack any more (#146): a session reads `domains/<name>/plugin/` in place, and a project's domain is
// the `domain` of its own `projects` entry in `.xenomoon.json`. What is left here is what the
// framework's own `plugin/` tree needs on this machine:
//   - the `hooks/*.generated` files (per-machine absolute paths the hooks read),
//   - the learning scaffolds (features/promotions/ensure-library.js),
//   - the manifest that declares both as install output (core/install-output.js),
// and one migration step: a copy installed the old way is cleaned by ./migrate-one-copy.js first.
//
// Idempotent + repairable: safe to re-run. Runs against the FRAMEWORK clone (frameworkDir), never
// the bound project — the project stays pure.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readInstallConfigStrict } from "../../lib/install-config.js";
import { loadDomain } from "../core/domain-resolver.js";
import { writeInstallOutput } from "../core/install-output.js";
import { ensureDomainLibrary } from "../features/promotions/ensure-library.js";
import { checkRoots } from "../features/library/library-io.js";
import { frameworkPluginDir } from "../core/project-domain.js";
import { migrateOneCopy } from "./migrate-one-copy.js";

/** The one shape of an install-config refusal; `reason` names the file. @param {string} reason */
const installConfigError = (reason) =>
  new Error(`install-capabilities: the install config cannot be updated — ${reason}`);

/** Write the framework-level install outputs into `<frameworkDir>/plugin/`, after migrating a copy
 * installed the old way. `domainName`, when given, is only checked to name a pack that loads; it is
 * neither copied nor written anywhere.
 * @param {string} frameworkDir the framework clone root
 * @param {string} [domainName] the picked domain pack (first project), checked only
 * @returns {{ generated: string[], migration: import("./migrate-one-copy.js").MigrationReport }} */
export function installCapabilities(frameworkDir, domainName) {
  if (domainName) loadDomain(domainName, frameworkDir);
  const pluginDir = frameworkPluginDir(frameworkDir);
  // PREFLIGHT — a config that cannot be read is refused before a single file is written.
  const cfgRead = readInstallConfigStrict(frameworkDir);
  if ("error" in cfgRead) throw installConfigError(cfgRead.error);

  // 1. An old copy first: the migration reads the old manifest to find the pack copies, so it runs
  //    before step 3 replaces that manifest.
  const migration = migrateOneCopy({ frameworkDir });
  if (migration.config.error) throw installConfigError(migration.config.error);

  // 2. Record where issuekit and the framework root are, INSIDE the plugin tree. Hooks are the one
  //    surface that must name them without a system prompt to lean on, and they can only infer the
  //    framework root from CLAUDE_PLUGIN_ROOT's parent, which holds solely while the plugin is loaded
  //    in place. A file written here travels with a copied plugin and carries an absolute path.
  //    Declared as install output: an ABSOLUTE, per-machine path must never be committed.
  /** @type {string[]} */
  const generated = [];
  const issuekitPathFile = path.join(pluginDir, "hooks", "issuekit-path.generated");
  writeFileSync(
    issuekitPathFile,
    path.join(frameworkDir, "ui", "server", "cli", "issuekit.js") + "\n",
  );
  generated.push(issuekitPathFile);
  const frameworkRootFile = path.join(pluginDir, "hooks", "framework-root.generated");
  writeFileSync(frameworkRootFile, frameworkDir + "\n");
  generated.push(frameworkRootFile);

  // 3. Declare what was written. This REPLACES the manifest (the install owns it), so the learning
  //    scaffolds are ensured right after — they append themselves, and one run leaves a full list.
  writeInstallOutput(pluginDir, generated);
  ensureDomainLibrary(pluginDir);

  // 4. Every kind index of the framework library rebuilt from its records, with the strict gate
  //    `check:library` runs — the final guard on what the tree holds after the migration.
  const { errors } = checkRoots([path.join(pluginDir, "library")], true);
  if (errors.length)
    throw new Error(
      "install-capabilities: the framework library fails the strict check:\n" +
        errors.map((e) => `  ${e}`).join("\n"),
    );
  return { generated, migration };
}

/** One line saying what the migration did. @param {import("./migrate-one-copy.js").MigrationReport} r
 * @returns {string} */
export function migrationLine(r) {
  if (r.nothingToDo)
    return "install-capabilities: no old pack copy in plugin/ — nothing to migrate.";
  return (
    `install-capabilities: migrated the old "${r.pack ?? "?"}" pack copy out of plugin/ — ` +
    `${r.removed.length} removed, ${r.setAside.length} kept under plugin/.xenomoon/migrated/, ` +
    `${r.hookEntriesDropped} hooks.json entries dropped, ` +
    `${r.config.projectsTagged.length} project entries given the domain.`
  );
}

// --- CLI: `node ui/server/cli/install-capabilities.js` (used by `xenomoon update`) ------------
// Rewrites the framework-level outputs and migrates an old pack copy — repair after a pull.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const frameworkDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  console.log(migrationLine(installCapabilities(frameworkDir).migration));
}
