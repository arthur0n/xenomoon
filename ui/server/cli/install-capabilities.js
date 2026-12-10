// install-capabilities — the framework-level outputs of an install. Nothing is copied from a domain
// pack any more (#146): a session reads `domains/<name>/plugin/` in place, and a project's domain is
// the `domain` of its own `projects` entry in `.xenomoon.json`. What is left here is what the
// framework's own `plugin/` tree needs on this machine:
//   - the `hooks/*.generated` files (per-machine absolute paths the hooks read),
//   - the learning scaffolds (features/promotions/ensure-library.js),
//   - the manifest that declares both as install output (core/install-output.js),
// and two migrations: an old pack copy (./migrate-one-copy.js) first; the install's own v0.2 library
// records to OKF v0.3 before the strict check.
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
import { checkRoots, defaultRoots } from "../features/library/library-io.js";
import { migrateLibraryV03 } from "../features/library/library-migrate.js";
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
 * @returns {{ generated: string[], migration: import("./migrate-one-copy.js").MigrationReport,
 *   library: string[] }} `library`: the lines {@link migrateLibraries} printed */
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

  // 4. An install keeps records of its own (promoted lessons) that a pull does not rewrite: they
  //    are moved to OKF v0.3 here, before the strict check below would refuse their v0.2 keys.
  const library = migrateLibraries(frameworkDir);
  for (const line of library) console.log(line);

  // 5. Every kind index of the framework library rebuilt from its records, with the strict gate
  //    `check:library` runs — the final guard on what the tree holds after the migration.
  const { errors } = checkRoots([path.join(pluginDir, "library")], true);
  if (errors.length)
    throw new Error(
      "install-capabilities: the framework library fails the strict check:\n" +
        errors.map((e) => `  ${e}`).join("\n"),
    );
  return { generated, migration, library };
}

/** Move every library root of the install (the strict check's own roots) from OKF v0.2 to v0.3.
 * One line per root that changed; a root with problems is left untouched and named with them; a
 * root with nothing to do says nothing. Never throws for one root, a reported problem or a thrown
 * error alike: the root is named and the next one is moved; the strict check reports what is left.
 * @param {string} frameworkDir @returns {string[]} */
export function migrateLibraries(frameworkDir) {
  /** @type {string[]} */
  const lines = [];
  for (const root of defaultRoots(frameworkDir)) {
    const rel = path.relative(frameworkDir, root);
    const { changes, problems } = migrateRoot(root);
    if (problems.length)
      lines.push(
        `install-capabilities: ${rel} not moved to OKF v0.3 — nothing written there, ` +
          `${problems.length} problem(s) to fix by hand:\n` +
          problems.map((p) => `  ${p}`).join("\n"),
      );
    else if (changes.length)
      lines.push(
        `install-capabilities: ${rel} moved to OKF v0.3 — ${changes.length} file(s) changed.`,
      );
  }
  return lines;
}

/** One root's migration; an error it throws (a record it cannot read) becomes its one problem.
 * @param {string} root @returns {{ changes: unknown[], problems: string[] }} */
function migrateRoot(root) {
  try {
    return migrateLibraryV03(root);
  } catch (e) {
    return { changes: [], problems: [e instanceof Error ? e.message : String(e)] };
  }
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
