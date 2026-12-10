// Materialize the framework's per-project working files into a project directory, so the
// committed project stays pure (both are gitignored) while the plugin remains the single
// source of truth. Regenerated deterministically on server startup, `doctor`, `forge new`.
//
//   • tools/   — COPIED (recursively) from plugin/tools. A binary-backed engine runs the
//                verify/gen helpers from inside the project, so they must be real
//                files in the project. Read-only at runtime; new tools are added to the plugin.
//                Recursion also brings tools/lib/ — the runtime stdlib of class_name helpers
//                the project preloads (NodeBuilder, MeshFlasher, …).
//   • library/ — SYMLINKED to plugin/library. Researcher agents READ sources and WRITE
//                verdicts/digests here; a symlink keeps the framework the single source
//                so that knowledge persists in the plugin, not a throwaway project copy.
//   • x-shared-assets/ — SYMLINKED to the external asset library (config.js ASSET_LIBRARY):
//                free-library example assets the project uses but keeps OUTSIDE its tree. Unlike
//                library/, this link carries no scan-ignore marker — the engine must scan it.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  chmodSync,
  statSync,
  lstatSync,
  readlinkSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { FRAMEWORK_PLUGIN_DIR, ASSET_LIBRARY, RES_ASSET_MOUNT, DOMAIN } from "../core/config.js";
import { generateManifest } from "./gen-manifest.js";
import { internalLibraryRoot, INTERNAL_LIBRARY_DIR } from "../features/library/project-library.js";

const TOOLS_SRC = path.join(FRAMEWORK_PLUGIN_DIR, "tools");
const LIB_SRC = path.join(FRAMEWORK_PLUGIN_DIR, "library");

/** Copy plugin/tools → <projectDir>/tools (recursively, including tools/lib/ — the runtime
 * stdlib), overwriting only when the source is newer or the file is missing. Additive: never
 * deletes files it didn't write, so a project's own tools survive.
 * @param {string} projectDir @returns {{copied:number, fresh:number}} */
export function materializeTools(projectDir) {
  const tally = { copied: 0, fresh: 0 };
  if (!existsSync(TOOLS_SRC)) return tally;
  copyTreeAdditive(TOOLS_SRC, path.join(projectDir, "tools"), tally);
  return tally;
}

/** Recursively copy srcDir → dstDir, overwriting a file only when the source is newer or the
 * destination is missing (additive: never deletes). Recurses into subdirectories so the runtime
 * stdlib in tools/lib/ is materialized too. Executable scripts — `.sh` or any extensionless file
 * with a `#!` shebang (e.g. `forge-facts`) — are made runnable.
 * @param {string} srcDir @param {string} dstDir @param {{copied:number, fresh:number}} tally */
function copyTreeAdditive(srcDir, dstDir, tally) {
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, entry.name);
    const d = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyTreeAdditive(s, d, tally);
      continue;
    }
    if (!entry.isFile()) continue;
    if (existsSync(d) && statSync(d).mtimeMs >= statSync(s).mtimeMs) {
      tally.fresh++;
      continue;
    }
    copyFileSync(s, d);
    if (entry.name.endsWith(".sh") || isShebangScript(s)) chmodSync(d, 0o755);
    tally.copied++;
  }
}

/** Whether a file begins with a `#!` shebang — used to give extensionless tool scripts (e.g.
 * `tools/forge-facts`) the executable bit on materialize. @param {string} file @returns {boolean} */
function isShebangScript(file) {
  try {
    return readFileSync(file, "utf8").startsWith("#!");
  } catch {
    return false;
  }
}

/** Default content of a fresh `<project>/.xenomoon/write-grants` — the background-write
 * lever allow-project-edits.sh reads. Seeded with the learning loop's ONE designated
 * project-side record home (`.claude/library`): without it, every backgrounded researcher
 * that tries to record a finding dies on the SDK's async auto-deny — a run-killer no
 * status surface reports. The rest of `.claude/` stays human-gated as doctrine demands. */
const WRITE_GRANTS_TEMPLATE = `# Xenomoon background write-grants — one path prefix per line (relative to the project
# root, or absolute). A line here IS the human approval: a backgrounded sub-agent may
# Write/Edit under it without an interactive prompt (plugin/hooks/allow-project-edits.sh).
# Keep grants narrow: list the folder an agent OWNS as its output, never a tree it merely
# explores. Delete a line to revoke.
${INTERNAL_LIBRARY_DIR}
`;

/** Seed `<projectDir>/.xenomoon/write-grants` (create-only — an existing file is the
 * human's edit and is never touched) and make sure the granted record home exists.
 * Runs for EVERY domain: `.xenomoon/` is the framework's always-allowed project-side
 * state dir, and the learning loop writes records regardless of materialization.
 * @param {string} projectDir @returns {{ seeded: boolean }} */
export function ensureWriteGrants(projectDir) {
  // Never conjure a project out of a bad binding — only seed into a dir that exists.
  if (!existsSync(projectDir)) return { seeded: false };
  const stateDir = path.join(projectDir, ".xenomoon");
  const grants = path.join(stateDir, "write-grants");
  mkdirSync(internalLibraryRoot(projectDir), { recursive: true });
  if (existsSync(grants)) return { seeded: false };
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(grants, WRITE_GRANTS_TEMPLATE);
  return { seeded: true };
}

/** Ensure <projectDir>/library is a symlink to the plugin's library (the single source
 * researcher agents read and write). Idempotent: repoints a stale link, but leaves a real
 * directory in place untouched (a project that committed its own library) rather than
 * clobbering it. @param {string} projectDir @returns {{linked:boolean, reason:string}} */
export function ensureLibraryLink(projectDir) {
  if (!existsSync(LIB_SRC)) return { linked: false, reason: "no plugin library" };
  const link = path.join(projectDir, "library");
  let cur = null;
  try {
    cur = lstatSync(link);
  } catch {
    // link absent — cur stays null
  }
  if (cur?.isSymbolicLink()) {
    if (path.resolve(path.dirname(link), readlinkSync(link)) === path.resolve(LIB_SRC)) {
      return { linked: true, reason: "already linked" };
    }
    rmSync(link);
  } else if (cur) {
    return { linked: false, reason: "a real library/ exists — left untouched" };
  }
  symlinkSync(LIB_SRC, link);
  return { linked: true, reason: "created" };
}

/** Ensure <projectDir>/x-shared-assets is a symlink to the external shared-asset library
 * (config.js ASSET_LIBRARY) — free-library example assets the project uses but keeps OUTSIDE its
 * tree. NOTE: unlike ensureLibraryLink (whose source carries a scan-ignore marker so the engine
 * skips it), this link MUST be scanned by the engine — do NOT add a scan-ignore marker anywhere up
 * this chain, or the assets silently fail to import. Creates the external dir + its models/ and textures/ subdirs
 * first (it may start empty) so the symlink resolves. Idempotent: repoints a stale link, but
 * leaves a real directory untouched (a project that vendored its own).
 * @param {string} projectDir @returns {{linked:boolean, reason:string}} */
export function ensureAssetLibraryLink(projectDir) {
  mkdirSync(path.join(ASSET_LIBRARY, "models"), { recursive: true });
  mkdirSync(path.join(ASSET_LIBRARY, "textures"), { recursive: true });
  const link = path.join(projectDir, RES_ASSET_MOUNT);
  let cur = null;
  try {
    cur = lstatSync(link);
  } catch {
    // link absent — cur stays null
  }
  if (cur?.isSymbolicLink()) {
    if (path.resolve(path.dirname(link), readlinkSync(link)) === path.resolve(ASSET_LIBRARY)) {
      return { linked: true, reason: "already linked" };
    }
    rmSync(link);
  } else if (cur) {
    return { linked: false, reason: `a real ${RES_ASSET_MOUNT}/ exists — left untouched` };
  }
  symlinkSync(ASSET_LIBRARY, link);
  return { linked: true, reason: "created" };
}

/** Prepare a project directory to be driven by the framework: tools copied, library linked,
 * the external shared-asset library mounted.
 * @param {string} projectDir */
export function prepareGame(projectDir) {
  // Every domain gets the background-write lever: without a seeded write-grants file the
  // learning loop's backgrounded researchers die on the async auto-deny when recording
  // project-side findings (.claude/library). Create-only, so it is side-effect-free on
  // every later run.
  const grants = ensureWriteGrants(projectDir);
  // Agnostic default: write NOTHING ELSE into the bound project unless the domain opts in.
  // A binary-backed engine needs real files in the project tree; app (and any future domain)
  // binds purely from the framework's own .xenomoon.json, so the project stays pristine. A
  // no-op return keeps every caller (server startup, doctor, forge new, the CLI) silent.
  if (!DOMAIN.materializeIntoProject) {
    return {
      tools: { copied: 0, fresh: 0 },
      lib: { linked: false, reason: "domain materializes nothing into the project" },
      assets: { linked: false, reason: "domain materializes nothing into the project" },
      manifest: null,
      grants,
    };
  }
  const tools = materializeTools(projectDir);
  const lib = ensureLibraryLink(projectDir);
  const assets = ensureAssetLibraryLink(projectDir);
  // Tools are now in place, so the manifest's capability list reflects them. Generate after
  // copy. Best-effort: a manifest failure must not break the materialize/doctor/new path.
  let manifest = null;
  try {
    manifest = generateManifest(projectDir);
  } catch {
    /* non-fatal — agents fall back to re-deriving facts if the manifest is absent */
  }
  return { tools, lib, assets, manifest, grants };
}

// CLI: `node ui/server/cli/materialize.js [projectDir]`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { PROJECT_DIR } = await import("../core/config.js");
  const target = process.argv[2] ? path.resolve(process.argv[2]) : PROJECT_DIR;
  const { tools, lib, assets } = prepareGame(target);
  console.log(
    `materialize: ${target} — tools copied ${tools.copied}/${tools.copied + tools.fresh}, library ${lib.reason}, ${RES_ASSET_MOUNT} ${assets.reason}.`,
  );
}
