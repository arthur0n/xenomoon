// install-capabilities — the DOMAIN PICKER's one job. A domain is an install-time selector: it
// chooses which agents/skills/hooks/orchestrator get installed into the framework's single
// capability tree (`plugin/`). This copies the picked pack's capabilities INTO `plugin/` and bakes the
// pack's runtime settings into the framework config, after which there is no "domain" at runtime — it
// is just the framework, one tree. Nothing under `domains/` is read once the framework is running.
//
// Idempotent + repairable: safe to re-run on an already-installed clone (it re-copies and re-bakes).
// Runs against the FRAMEWORK clone (frameworkDir), never the bound project — the project stays pure.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  chmodSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseJSON } from "../../lib/json.js";
import { readInstallConfigStrict } from "../../lib/install-config.js";
import {
  loadDomain,
  resolvePackDir,
  readProjectLock,
  writeProjectLock,
  PROJECT_LOCK_FILE,
} from "../core/domain-resolver.js";
import { writeInstallOutput, isInstallOutput } from "../core/install-output.js";
import { ensureDomainLibrary } from "../features/promotions/ensure-library.js";
import { checkRoots } from "../features/library/library-io.js";
import { mergeInstallConfig } from "./project-entry.js";
import { frameworkPluginDir } from "../core/project-domain.js";

/** Capability subdirs copied from the pack's plugin into the framework plugin. `.claude-plugin/`
 * (the pack's own manifest) is deliberately NOT copied — the base `plugin/.claude-plugin/plugin.json`
 * stays the single manifest. `hooks/` is handled separately (scripts copied + hooks.json merged).
 * @type {string[]} */
// Commands are NOT here. The framework ships none: a stage's method lives in its skill, its routing
// in the spine, and the dispatch layer in an orchestrator skill — one source each, instead of a
// command file and a skill drifting apart. A pack that ships a commands/ directory is shipping a
// second copy of something, so it is not installed.
const CAP_SUBDIRS = ["agents", "skills", "library"];

/** Filenames that cannot be declared as install output without changing what the manifest matches:
 * gitignore metacharacters, control characters, or leading/trailing whitespace. */
const UNSAFE_NAME = /[\n\r\0*?[\]!#\\]|^\s|\s$/;

/** Recursively copy srcDir → dstDir, overwriting on every run (the pack is the source of truth for
 * what it installs). Executable `.sh` scripts keep their bit. Every destination file is pushed to
 * `written` so the installer can DECLARE its own output (see core/install-output.js) — except a
 * `merged` one: copied only when the target has none, and declared only when it is install output
 * (this run created it, or `ownedBefore` says an earlier install did). A merged file that was
 * already there and not ours is CORE's tracked file.
 * @param {string} srcDir @param {string} dstDir @param {string[]} written
 * @param {(dst: string) => boolean} [merged] @param {(dst: string) => boolean} [ownedBefore] */
function copyTree(srcDir, dstDir, written, merged = () => false, ownedBefore = () => false) {
  mkdirSync(dstDir, { recursive: true });
  for (const e of readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, e.name);
    const d = path.join(dstDir, e.name);
    if (e.isDirectory()) copyTree(s, d, written, merged, ownedBefore);
    else if (e.isFile() && merged(d)) {
      if (!existsSync(d)) {
        copyFileSync(s, d);
        written.push(d);
      } else if (ownedBefore(d)) written.push(d);
    } else if (e.isFile()) {
      copyFileSync(s, d);
      if (e.name.endsWith(".sh")) chmodSync(d, 0o755);
      written.push(d);
    }
  }
}

/** Refuse the install BEFORE any write when the pack ships ignore semantics.
 *
 * A pack may not carry a `.gitignore`: copied into `plugin/`, it is LIVE git configuration for that
 * subtree, able to hide framework files that are not install output at all — the inverse of what
 * the install manifest is for. Ignore rules for that tree belong to the framework, and the only one
 * is the generated manifest at its root. `check-install-paths.js` reports the same condition at
 * `npm run validate` time so a pack author hears it first; this is the runtime backstop, and it
 * runs as a PREFLIGHT so a rejected pack leaves `plugin/` untouched rather than half-overlaid.
 * @param {string} packDir @param {string} domainName */
function preflightPack(packDir, domainName) {
  /** @type {string[]} */
  const offenders = [];
  const walk = (/** @type {string} */ dir) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (UNSAFE_NAME.test(e.name)) offenders.push(`${p}  (unsafe name)`);
        walk(p);
      } else if (e.name === ".gitignore") offenders.push(`${p}  (ships ignore semantics)`);
      // A name carrying gitignore syntax would become an extra RULE in the generated manifest — a
      // newline splits one entry in two, `*` matches siblings, `!` re-includes — letting install
      // output hide framework files it never wrote. Entries are escaped when written, but a name
      // this exotic is a defect in the pack, so refuse it rather than quietly encode it.
      else if (UNSAFE_NAME.test(e.name)) offenders.push(`${p}  (unsafe name)`);
    }
  };
  for (const sub of [...CAP_SUBDIRS, "hooks"]) walk(path.join(packDir, sub));
  if (offenders.length)
    throw new Error(
      `domain pack "${domainName}" has files that cannot be safely installed — nothing was ` +
        `installed:\n${offenders.map((f) => `  ${f}`).join("\n")}\n` +
        "A pack must not carry a .gitignore (installed into plugin/ it is live git config for that " +
        "subtree) nor a filename containing gitignore syntax or control characters (it would " +
        "become an extra ignore rule). Both can hide framework files that are not install output.",
    );
}

/** The one shape of an install-config refusal; `reason` names the file. @param {string} reason */
const installConfigError = (reason) =>
  new Error(`install-capabilities: the install config cannot be updated — ${reason}`);

/** The one shape of a strict-library refusal. @param {string} domainName @param {string[]} errors */
function libraryError(domainName, errors) {
  return new Error(
    `domain pack "${domainName}": the installed library fails the strict check:\n` +
      errors.map((e) => `  ${e}`).join("\n"),
  );
}

/** A kind index of the library rooted at `libDir`. @param {string} libDir @param {string} d */
const isKindIndexOf = (libDir, d) =>
  path.basename(d) === "index.md" && path.dirname(path.dirname(d)) === libDir;

/** Refuse BEFORE any write when the library the install would produce fails the strict check. The
 * merge (CORE library, then the pack's, kind indexes kept) is staged in a temp dir and checked with
 * `write` on — the exact state step 3c checks — so an index that is merely stale (rebuilt anyway)
 * and links between CORE and pack records are judged as installed, not per root.
 * @param {string} pluginDir @param {string} packDir @param {string} domainName */
function preflightLibrary(pluginDir, packDir, domainName) {
  const packLib = path.join(packDir, "library");
  if (!existsSync(packLib)) return;
  const stage = mkdtempSync(path.join(os.tmpdir(), "xenomoon-install-library-"));
  try {
    const coreLib = path.join(pluginDir, "library");
    if (existsSync(coreLib)) copyTree(coreLib, stage, []);
    copyTree(packLib, stage, [], (d) => isKindIndexOf(stage, d));
    const { errors } = checkRoots([stage], true);
    if (errors.length) throw libraryError(domainName, errors);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/** Merge a domain pack's hooks.json into the framework's, concatenating per-event hook lists. The
 * hook scripts they reference (via `${CLAUDE_PLUGIN_ROOT}/hooks/...`) are copied alongside into
 * `plugin/hooks/`, so the merged paths resolve. @param {string} baseFile @param {string} packFile */
function mergeHooks(baseFile, packFile) {
  if (!existsSync(packFile)) return;
  /** @param {string} f @returns {{description?:string, hooks?:Record<string, unknown[]>}} */
  const readHooks = (f) =>
    /** @type {{description?:string, hooks?:Record<string, unknown[]>}} */ (
      parseJSON(readFileSync(f, "utf8"))
    );
  const base = existsSync(baseFile) ? readHooks(baseFile) : { hooks: {} };
  const pack = readHooks(packFile);
  const merged = { ...(base.hooks ?? {}) };
  // Dedupe by structural equality so re-installing the same domain is idempotent (the base already
  // carries a prior install's merged entries — re-adding them would duplicate the hooks).
  for (const [event, list] of Object.entries(pack.hooks ?? {})) {
    const existing = merged[event] ?? [];
    const seen = new Set(existing.map((h) => JSON.stringify(h)));
    const additions = (Array.isArray(list) ? list : []).filter((h) => !seen.has(JSON.stringify(h)));
    merged[event] = [...existing, ...additions];
  }
  writeFileSync(
    baseFile,
    JSON.stringify({ description: base.description, hooks: merged }, null, 2) + "\n",
  );
}

/** Install a domain pack's capabilities into the framework's single `plugin/` tree and bake the
 * pack's runtime descriptor into `.xenomoon.json`. After this, `plugin/` holds every installed
 * agent/skill/command/hook + `plugin/orchestrator.md`, and the runtime reads the baked descriptor —
 * no `domains/` on any runtime path.
 * @param {string} frameworkDir the framework clone root
 * @param {string} domainName the picked domain pack
 * @returns {{ copied: string[], descriptor: import("../core/domain-resolver.js").DomainDescriptor }} */
export function installCapabilities(frameworkDir, domainName) {
  const descriptor = loadDomain(domainName, frameworkDir);
  const packDir = path.join(frameworkDir, descriptor.plugin); // domains/<name>/plugin
  const pluginDir = frameworkPluginDir(frameworkDir);

  // PREFLIGHT — validate the whole install surface BEFORE writing a single file. Rejecting a bad
  // pack file mid-copy would leave the earlier files already written and undeclared (the manifest
  // is regenerated at the END), which is the exact publish/hide hazard this module exists to
  // remove. Refuse the install as a whole, or perform it as a whole.
  preflightPack(packDir, domainName);
  preflightLibrary(pluginDir, packDir, domainName);
  const cfgRead = readInstallConfigStrict(frameworkDir);
  if ("error" in cfgRead) throw installConfigError(cfgRead.error);
  const copied = [];
  /** Every file this run writes into `plugin/` — the input to `plugin/.gitignore`. @type {string[]} */
  const written = [];

  // 1. Capabilities: agents / skills / library → the single plugin tree.
  //    A kind index (`library/<kind>/index.md`) is DERIVED from that kind's records, and CORE
  //    tracks some of them — so, like hooks.json in step 2, it is merged, not overwritten: the pack's
  //    copy lands only where CORE has none, and step 3c regenerates every index from CORE + pack
  //    records. Only a pack-only index is install output: one this run creates, or one the previous
  //    manifest already declared (a re-install finds it present — it is still ours, not CORE's).
  const libDir = path.join(pluginDir, "library");
  const ownedBefore = (/** @type {string} */ d) => isInstallOutput(pluginDir, d);
  for (const sub of CAP_SUBDIRS) {
    const src = path.join(packDir, sub);
    if (!existsSync(src)) continue;
    copyTree(src, path.join(pluginDir, sub), written, (d) => isKindIndexOf(libDir, d), ownedBefore);
    copied.push(sub);
  }

  // 2. Hooks: copy the pack's hook scripts, then merge its hooks.json into the base. The merged
  //    hooks.json is NOT install output — it is the framework's own file with the pack's entries
  //    concatenated in — so it stays tracked and out of the generated ignore list.
  const packHooks = path.join(packDir, "hooks");
  if (existsSync(packHooks)) {
    for (const e of readdirSync(packHooks, { withFileTypes: true }))
      if (e.isFile() && e.name !== "hooks.json") {
        const d = path.join(pluginDir, "hooks", e.name);
        mkdirSync(path.dirname(d), { recursive: true });
        copyFileSync(path.join(packHooks, e.name), d);
        if (e.name.endsWith(".sh")) chmodSync(d, 0o755);
        written.push(d);
      }
    mergeHooks(path.join(pluginDir, "hooks", "hooks.json"), path.join(packHooks, "hooks.json"));
    copied.push("hooks");
  }

  // 3. Orchestrator prompt: the pack's orchestrator.md becomes the framework's single orchestrator.
  const packOrch = path.join(frameworkDir, descriptor.orchestrator);
  if (existsSync(packOrch)) {
    const dst = path.join(pluginDir, "orchestrator.md");
    copyFileSync(packOrch, dst);
    written.push(dst);
    copied.push("orchestrator.md");
  }

  // 3a-bis. Record where issuekit actually is, INSIDE the plugin tree.
  //
  // Hooks are the one surface that must name it without a system prompt to lean on — a terminal
  // session gets the guards and nothing else — and they can only infer the framework root from
  // CLAUDE_PLUGIN_ROOT's parent, which holds solely while the plugin is loaded in place. Install a
  // plugin by a route that COPIES the directory and that inference breaks silently: the guard still
  // denies, but its advice degrades to a note with no path, pointing back at whatever `issuekit` is
  // on PATH. A file written here travels WITH the copy and carries an absolute path, so it keeps
  // working wherever the plugin ends up.
  // Declared as install output like everything else written here: it holds an ABSOLUTE, per-machine
  // path, so committing it would ship one install's layout to every clone.
  const issuekitPathFile = path.join(pluginDir, "hooks", "issuekit-path.generated");
  writeFileSync(
    issuekitPathFile,
    path.join(frameworkDir, "ui", "server", "cli", "issuekit.js") + "\n",
  );
  written.push(issuekitPathFile);

  // Same reason, second consumer: the consequential-action gate imports its matchers from
  // ui/lib/, and a hook that cannot find them stops gating the only surface it covers.
  const frameworkRootFile = path.join(pluginDir, "hooks", "framework-root.generated");
  writeFileSync(frameworkRootFile, frameworkDir + "\n");
  written.push(frameworkRootFile);

  // 3b. Declare what was written, so install output can never be staged as framework content.
  //     This REPLACES the manifest (the install owns it), so the learning scaffolds are ensured
  //     right after — they append themselves, and one install run leaves a complete list. Without
  //     this the scaffolds stay undeclared until doctor/promote next runs.
  writeInstallOutput(pluginDir, domainName, written);
  ensureDomainLibrary(pluginDir);

  // 3c. Rebuild every kind index of the installed library from its records (CORE's and the pack's),
  //     with the same strict gate `check:library` runs. preflightLibrary already refused a pack
  //     that fails it; this is the final guard on what actually landed.
  const { errors } = checkRoots([libDir], true);
  if (errors.length) throw libraryError(domainName, errors);

  // 4. Bake the pack's runtime descriptor into the framework config, so the runtime never resolves a
  //    live domain.json. `domain` (the name) is written by new.js; this adds the resolved values.
  const failed = mergeInstallConfig(frameworkDir, { domainDescriptor: descriptor });
  if (failed) throw installConfigError(failed);

  return { copied, descriptor };
}

// --- CLI: `node ui/server/cli/install-capabilities.js` (used by `xenomoon update`) ------------
// Re-applies the BAKED domain's overlay onto plugin/ — repair/refresh after a framework pull.
// Reads the domain name from .xenomoon.json; a clone with no baked domain is a no-op (trunk).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const frameworkDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  /** @type {string | undefined} */
  let domainName;
  /** @type {unknown} */
  let projectDirSetting;
  try {
    const cfg = /** @type {{ domain?: string, projectDir?: unknown }} */ (
      parseJSON(readFileSync(path.join(frameworkDir, ".xenomoon.json"), "utf8"))
    );
    domainName = cfg.domain;
    projectDirSetting = cfg.projectDir;
  } catch {
    /* no config — trunk / uninstalled clone */
  }
  if (!domainName) {
    console.log("install-capabilities: no baked domain in .xenomoon.json — nothing to overlay.");
  } else {
    // A clone bound to a RENAMED pack heals here: resolvePackDir maps the baked (old) name onto the
    // pack that claims it via `formerNames`. Without this the clone cannot even update to receive
    // the fix — loadDomain throws first (observed: `expo` → `expoapp` bricked `xenomoon update`).
    const current = resolvePackDir(domainName, frameworkDir);

    // INSTALL FIRST, then persist the new name. The overlay is what makes the rename true; writing
    // the bindings before it succeeds would claim a migration that did not happen — and on a
    // malformed pack the retry would start from the new name, erasing the evidence that the clone
    // is mid-migration. Install throws → nothing is rewritten and the old binding still describes
    // what is actually on disk.
    const { copied } = installCapabilities(frameworkDir, current);
    console.log(
      `install-capabilities: re-applied the "${current}" pack overlay (${copied.join(", ") || "nothing to copy"}).`,
    );

    if (current !== domainName) {
      const failed = mergeInstallConfig(frameworkDir, { domain: current });
      if (failed) throw installConfigError(failed);
      // The project's OWN lock is the authoritative binding, so migrate it too — healing only the
      // framework config would leave the two disagreeing by name while meaning the same pack.
      const projectDir = typeof projectDirSetting === "string" ? projectDirSetting : null;
      const lockMigrated = projectDir && readProjectLock(projectDir) === domainName;
      if (lockMigrated) writeProjectLock(projectDir, current);
      console.log(
        `install-capabilities: pack "${domainName}" was renamed to "${current}" — binding updated` +
          (lockMigrated ? ` (framework config + the project's ${PROJECT_LOCK_FILE}).` : "."),
      );
    }
  }
}
