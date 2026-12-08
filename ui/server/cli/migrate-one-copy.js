// migrate-one-copy (#146) — take back what the old domain install copied into the framework's own
// `plugin/` tree. Sessions now read a pack in place from `domains/<name>/plugin/`, so the copies
// (skills, library records, hook scripts, merged hooks.json entries, `plugin/orchestrator.md`) go,
// and the install domain moves from the config root onto each project entry.
//
// Nothing is lost: a copy that differs from its pack source (a local edit), or whose source is
// gone, is MOVED to `plugin/.xenomoon/migrated/<same path>` (git-ignored). Idempotent: a second run,
// or a copy that never had a pack installed, changes nothing.
//
// Per manifest entry (`plugin/.gitignore`, ui/server/core/install-output.js):
// - `.gitignore`            the manifest itself; rewritten at the end, removed when it lists nothing.
// - `hooks/*.generated`     kept and still listed: per-machine absolute paths the hooks read
//                           (plugin/hooks/issuekit-path.sh, plugin/hooks/project-policy.mjs).
// - learning scaffolds      (features/promotions/ensure-library.js — doctor and promote seed them
//                           again): kept and still listed, unless the file is the pack's own copy
//                           (then it is a pack copy, below). A kind index is rebuilt from the
//                           records that are left.
// - kind index (non-scaffold) kept while its folder still holds records, else a pack copy.
// - anything else           a pack copy: removed when byte-identical to the pack source, else moved.
//
// The manifest may be missing, or miss a copy: every file of the pack (each file under
// `domains/<pack>/plugin/`, and the pack orchestrator as `orchestrator.md`) whose same path under
// `plugin/` exists and that git does NOT track is walked as if listed. A tracked file is never
// touched; outside a git checkout this fallback finds nothing (tracked cannot be told).
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { parseJSON } from "../../lib/json.js";
import { readInstallConfigStrict, updateInstallConfig } from "../../lib/install-config.js";
import { buildIndex, RESERVED } from "../../lib/records.js";
import { resolvePackDir } from "../core/domain-resolver.js";
import { writeInstallOutput } from "../core/install-output.js";
import { domainPluginDirOf, frameworkPluginDir } from "../core/project-domain.js";
import { entryForDir } from "./project-entry.js";
import { checkRoots } from "../features/library/library-io.js";
import { ensureDomainLibrary } from "../features/promotions/ensure-library.js";

const MANIFEST = ".gitignore";
const MIGRATED = path.join(".xenomoon", "migrated");

/**
 * @typedef {object} MigrationReport
 * @property {string | null} pack        the pack the old install copied, or null (never installed)
 * @property {string[]} removed          plugin-relative paths deleted (identical to the pack source)
 * @property {string[]} setAside         plugin-relative paths moved under plugin/.xenomoon/migrated/
 * @property {{ path: string, why: string }[]} kept  manifest entries left in place, and why
 * @property {number} hookEntriesDropped hooks.json entries the pack had merged in, now removed
 * @property {"rewritten" | "removed" | "unchanged" | "absent"} manifest
 * @property {string[]} indexesRebuilt   kind indexes rewritten from the records that are left
 * @property {string[]} libraryErrors    the strict library check after the migration ([] = passes)
 * @property {{ projectsTagged: string[], removedKeys: string[], rootDomainKept: boolean,
 *   error: string | null }} config  `rootDomainKept`: an old single-project install (a root
 *   `projectDir` with no `projects` entry) keeps the root `domain`, its only binding
 * @property {boolean} nothingToDo       true when the run changed nothing
 */

/** @param {string} file @returns {string | null} */
const readOrNull = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** Plugin-relative paths the manifest lists (anchored, escaped entries → plain paths).
 * @param {string} text @returns {string[]} */
const manifestPaths = (text) =>
  text
    .split("\n")
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => l.replace(/^\//, "").replace(/\\(.)/g, "$1"));

/** The pack the old install named: the config root `domain`, else the baked descriptor's name,
 * else the manifest header. @param {Record<string, unknown>} cfg @param {string | null} manifest
 * @returns {string | null} */
function oldPackName(cfg, manifest) {
  if (typeof cfg.domain === "string" && cfg.domain) return cfg.domain;
  const d = /** @type {{ name?: unknown } | undefined} */ (cfg.domainDescriptor);
  if (d && typeof d.name === "string" && d.name) return d.name;
  return manifest?.match(/^# Files the '([^']+)' pack install wrote/m)?.[1] ?? null;
}

/** The pack folder name a (possibly renamed) pack is now under. @param {string} name
 * @param {string} frameworkDir */
function packDirName(name, frameworkDir) {
  try {
    return resolvePackDir(name, frameworkDir);
  } catch {
    return name;
  }
}

/** The learning scaffolds ensure-library.js seeds, plugin-relative → seed text, read from a run of
 * the real seeder in a temp dir so the two never drift. @returns {Map<string, string>} */
function scaffoldSeeds() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "xenomoon-migrate-seeds-"));
  try {
    /** @type {Map<string, string>} */
    const seeds = new Map();
    for (const f of ensureDomainLibrary(dir))
      seeds.set(path.relative(dir, f).split(path.sep).join("/"), readFileSync(f, "utf8"));
    return seeds;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Does the kind folder of `rel` (`library/<kind>/index.md`) still hold a record file?
 * @param {string} pluginDir @param {string} rel */
function kindHasRecords(pluginDir, rel) {
  const dir = path.join(pluginDir, path.dirname(rel));
  return readdirSync(dir).some((f) => f.endsWith(".md") && !RESERVED.has(f));
}

const KIND_INDEX = /^library\/[^/]+\/index\.md$/;

/** What to do with one manifest-listed file that exists.
 * @param {{ rel: string, text: string, source: string | null, seed: string | undefined,
 *   pluginDir: string }} f
 * @returns {{ act: "keep", why: string } | { act: "remove" } | { act: "move" }} */
function decide({ rel, text, source, seed, pluginDir }) {
  if (/^hooks\/[^/]+\.generated$/.test(rel) && source === null)
    return { act: "keep", why: "generated per-machine path the hooks read" };
  if (seed !== undefined && text !== source)
    return { act: "keep", why: "learning scaffold (ensure-library seeds it)" };
  if (KIND_INDEX.test(rel)) {
    if (kindHasRecords(pluginDir, rel)) return { act: "keep", why: "kind index of records left" };
    if (source !== null && buildIndex(text, []) === buildIndex(source, []))
      return { act: "remove" };
    return { act: "move" };
  }
  return text === source ? { act: "remove" } : { act: "move" };
}

/** Remove now-empty folders from `dir` up to (not including) `stop`. @param {string} dir
 * @param {string} stop */
function pruneEmpty(dir, stop) {
  for (let d = dir; d.startsWith(stop + path.sep); d = path.dirname(d)) {
    if (readdirSync(d).length) return;
    rmdirSync(d);
  }
}

/** Move `rel` under plugin/.xenomoon/migrated/, never over an earlier set-aside copy.
 * @param {string} pluginDir @param {string} rel @returns {string} the plugin-relative target */
function setAside(pluginDir, rel) {
  let target = path.join(MIGRATED, rel);
  for (let n = 1; existsSync(path.join(pluginDir, target)); n++)
    target = path.join(MIGRATED, `${rel}.${n}`);
  mkdirSync(path.dirname(path.join(pluginDir, target)), { recursive: true });
  renameSync(path.join(pluginDir, rel), path.join(pluginDir, target));
  return target.split(path.sep).join("/");
}

/** The pack source a manifest path was copied from, or null. @param {string} rel
 * @param {string} packPlugin @param {string} packOrch */
function sourceOf(rel, packPlugin, packOrch) {
  return readOrNull(rel === "orchestrator.md" ? packOrch : path.join(packPlugin, rel));
}

/** The plugin-relative paths git tracks under `pluginDir`, or null outside a git checkout. A
 * hook run's GIT_* variables are dropped so they never point git at another repo.
 * @param {string} pluginDir @returns {Set<string> | null} */
function trackedFiles(pluginDir) {
  const gitFree = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  try {
    const out = execFileSync("git", ["-C", pluginDir, "ls-files", "-z"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: gitFree,
    });
    return new Set(out.split("\0").filter(Boolean));
  } catch {
    return null;
  }
}

/** Plugin-relative paths of the pack's own files that sit untracked at the same path under
 * `plugin/`: copies the manifest may not list. Empty outside a git checkout.
 * @param {string} pluginDir @param {string} packPlugin @param {string} packOrch
 * @returns {string[]} */
function untrackedPackCopies(pluginDir, packPlugin, packOrch) {
  const tracked = trackedFiles(pluginDir);
  if (tracked === null) return [];
  /** @type {string[]} */
  const rels = existsSync(packOrch) ? ["orchestrator.md"] : [];
  if (existsSync(packPlugin))
    for (const f of readdirSync(packPlugin, { recursive: true, withFileTypes: true }))
      if (f.isFile())
        rels.push(
          path.relative(packPlugin, path.join(f.parentPath, f.name)).split(path.sep).join("/"),
        );
  return rels.filter(
    (rel) =>
      rel !== "hooks/hooks.json" && !tracked.has(rel) && existsSync(path.join(pluginDir, rel)),
  );
}

/** Walk the manifest: remove or set aside the pack copies, keep the rest.
 * @param {MigrationReport} report @param {string[]} listed @param {string} pluginDir
 * @param {string} packPlugin @param {string} packOrch @returns {string[]} paths still install output */
function migrateFiles(report, listed, pluginDir, packPlugin, packOrch) {
  const seeds = scaffoldSeeds();
  const tracked = trackedFiles(pluginDir);
  /** @type {string[]} */
  const still = [];
  for (const rel of listed) {
    if (rel === MANIFEST) continue;
    const abs = path.join(pluginDir, rel);
    const text = readOrNull(abs);
    if (text === null) continue; // listed but gone: drops out of the manifest
    if (tracked?.has(rel)) {
      // Framework content git tracks is never removed or moved, listed or not.
      report.kept.push({ path: rel, why: "tracked by git: framework content" });
      still.push(abs);
      continue;
    }
    const source = sourceOf(rel, packPlugin, packOrch);
    const verdict = decide({ rel, text, source, seed: seeds.get(rel), pluginDir });
    if (verdict.act === "keep") {
      report.kept.push({ path: rel, why: verdict.why });
      still.push(abs);
      continue;
    }
    if (verdict.act === "remove") {
      rmSync(abs);
      report.removed.push(rel);
    } else report.setAside.push(setAside(pluginDir, rel));
    pruneEmpty(path.dirname(abs), pluginDir);
  }
  return still;
}

/** @typedef {{ hooks?: Record<string, unknown[]> } & Record<string, unknown>} HooksFile */

/** The framework's own hooks.json at HEAD, or null outside a git checkout. @param {string} dir
 * @returns {HooksFile | null} */
function coreHooks(dir) {
  try {
    const text = execFileSync("git", ["-C", dir, "show", "HEAD:plugin/hooks/hooks.json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return /** @type {HooksFile} */ (parseJSON(text));
  } catch {
    return null;
  }
}

/** Drop from `hooks[event]` the pack's entries that are not the framework's own; an event left
 * empty that the framework does not have goes. @param {Record<string, unknown[]>} hooks
 * @param {string} event @param {unknown} list @param {unknown[] | undefined} own
 * @returns {number} entries dropped */
function unmergeEvent(hooks, event, list, own) {
  const keep = new Set((own ?? []).map((h) => JSON.stringify(h)));
  const theirs = new Set((Array.isArray(list) ? list : []).map((h) => JSON.stringify(h)));
  const before = hooks[event] ?? [];
  const after = before.filter((h) => keep.has(JSON.stringify(h)) || !theirs.has(JSON.stringify(h)));
  if (after.length || own) hooks[event] = after;
  else delete hooks[event];
  return before.length - after.length;
}

/** Drop from plugin/hooks/hooks.json the entries the pack's hooks.json merged in, keeping the
 * framework's own (HEAD) and any hand-added one. @param {string} frameworkDir
 * @param {string} pluginDir @param {string} packPlugin @returns {number} entries dropped */
function unmergeHooks(frameworkDir, pluginDir, packPlugin) {
  const file = path.join(pluginDir, "hooks", "hooks.json");
  const packText = readOrNull(path.join(packPlugin, "hooks", "hooks.json"));
  const baseText = readOrNull(file);
  if (packText === null || baseText === null) return 0;
  const pack = /** @type {HooksFile} */ (parseJSON(packText));
  const base = /** @type {HooksFile} */ (parseJSON(baseText));
  const core = coreHooks(frameworkDir);
  const hooks = { ...(base.hooks ?? {}) };
  let dropped = 0;
  for (const [event, list] of Object.entries(pack.hooks ?? {}))
    dropped += unmergeEvent(hooks, event, list, core?.hooks?.[event]);
  if (dropped) writeFileSync(file, JSON.stringify({ ...base, hooks }, null, 2) + "\n");
  return dropped;
}

/** Rewrite the manifest to `still`, or remove it when nothing is left. @param {string} pluginDir
 * @param {string[]} still @param {string | null} before null = there was none
 * @returns {MigrationReport["manifest"]} */
function rewriteManifest(pluginDir, still, before) {
  const file = path.join(pluginDir, MANIFEST);
  if (!still.length) {
    if (before === null) return "absent";
    rmSync(file);
    return "removed";
  }
  writeInstallOutput(pluginDir, still);
  if (readFileSync(file, "utf8") === before) return "unchanged";
  return "rewritten";
}

/** Tag every project entry without a `domain` with the old install domain, then drop the root
 * `domain` and `domainDescriptor` — through the one config writer. An old single-project install
 * (a root `projectDir` that no `projects` entry is for) keeps a root `domain`: config.js still
 * starts that project from the root `projectDir`, and the root `domain` is the only binding it
 * resolves (project-domain.js → domain-resolver.js resolveDomainName). No entry is made for it:
 * that needs a name and a port the old install never chose, and the root `projectDir` is not a
 * project the hub lists (profiles.js projectsOf).
 * @param {string} frameworkDir @param {string | null} pack @returns {MigrationReport["config"]} */
function migrateConfig(frameworkDir, pack) {
  /** @type {MigrationReport["config"]} */
  const out = { projectsTagged: [], removedKeys: [], rootDomainKept: false, error: null };
  const read = readInstallConfigStrict(frameworkDir);
  if ("error" in read) return { ...out, error: read.error };
  const cfg = read.config;
  if (!("domain" in cfg) && !("domainDescriptor" in cfg)) return out;
  const r = updateInstallConfig(frameworkDir, (now) => {
    const rest = { ...now };
    delete rest.domain;
    delete rest.domainDescriptor;
    out.removedKeys = ["domain", "domainDescriptor"].filter((k) => k in now);
    const projects = /** @type {Record<string, Record<string, unknown>>} */ (
      typeof now.projects === "object" && now.projects !== null ? now.projects : {}
    );
    if (pack && rootProjectUnlisted(frameworkDir, now, projects)) {
      rest.domain = pack;
      out.rootDomainKept = true;
      out.removedKeys = out.removedKeys.filter((k) => k !== "domain" || now.domain !== pack);
    }
    /** @type {Record<string, Record<string, unknown>>} */
    const tagged = {};
    for (const [name, entry] of Object.entries(projects)) {
      const has = typeof entry?.domain === "string" && entry.domain;
      if (!has && pack) out.projectsTagged.push(name);
      tagged[name] = has || !pack ? entry : { ...entry, domain: pack };
    }
    return { next: "projects" in now ? { ...rest, projects: tagged } : rest };
  });
  if ("error" in r)
    return { projectsTagged: [], removedKeys: [], rootDomainKept: false, error: r.error };
  return out;
}

/** True when `cfg` has a root `projectDir` that no `projects` entry is for.
 * @param {string} frameworkDir @param {Record<string, unknown>} cfg
 * @param {Record<string, Record<string, unknown>>} projects */
function rootProjectUnlisted(frameworkDir, cfg, projects) {
  if (typeof cfg.projectDir !== "string" || !cfg.projectDir) return false;
  /** @type {Record<string, import("./profiles.js").Profile>} */
  const valid = {};
  for (const [name, p] of Object.entries(projects))
    if (typeof p?.dir === "string" && p.dir)
      valid[name] = /** @type {import("./profiles.js").Profile} */ (p);
  return entryForDir(valid, path.resolve(cfg.projectDir), frameworkDir) === null;
}

/** Take the old install's pack copies out of `<frameworkDir>/plugin/`. See the file header.
 * @param {{ frameworkDir: string }} opts @returns {MigrationReport} */
export function migrateOneCopy({ frameworkDir }) {
  const pluginDir = frameworkPluginDir(frameworkDir);
  const manifest = readOrNull(path.join(pluginDir, MANIFEST));
  const read = readInstallConfigStrict(frameworkDir);
  const cfg = "error" in read ? {} : read.config;
  const name = oldPackName(cfg, manifest);
  /** @type {MigrationReport} */
  const report = {
    pack: name,
    removed: [],
    setAside: [],
    kept: [],
    hookEntriesDropped: 0,
    manifest: manifest === null ? "absent" : "unchanged",
    indexesRebuilt: [],
    libraryErrors: [],
    config: { projectsTagged: [], removedKeys: [], rootDomainKept: false, error: null },
    nothingToDo: true,
  };
  if (name !== null) {
    const dirName = packDirName(name, frameworkDir);
    const packPlugin = domainPluginDirOf(frameworkDir, dirName);
    const packOrch = path.join(frameworkDir, "domains", dirName, "orchestrator.md");
    const listed = manifest === null ? [] : manifestPaths(manifest);
    const unlisted = untrackedPackCopies(pluginDir, packPlugin, packOrch).filter(
      (rel) => !listed.includes(rel),
    );
    if (manifest !== null || unlisted.length) {
      const still = migrateFiles(report, [...listed, ...unlisted], pluginDir, packPlugin, packOrch);
      report.manifest = rewriteManifest(pluginDir, still, manifest);
    }
    report.hookEntriesDropped = unmergeHooks(frameworkDir, pluginDir, packPlugin);
    const lib = checkRoots([path.join(pluginDir, "library")], true);
    report.indexesRebuilt = lib.wrote;
    report.libraryErrors = lib.errors;
  }
  report.config = migrateConfig(frameworkDir, name);
  report.nothingToDo =
    !report.removed.length &&
    !report.setAside.length &&
    !report.hookEntriesDropped &&
    (report.manifest === "unchanged" || report.manifest === "absent") &&
    !report.indexesRebuilt.length &&
    !report.config.removedKeys.length;
  return report;
}
