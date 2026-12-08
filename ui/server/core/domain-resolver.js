// Domain resolver — the seam that lets the (domain-agnostic) spine ask for the values
// that change per target domain instead of hardcoding them. A "domain pack" lives at
// domains/<name>/ and declares those values in domain.json. The spine never branches on
// the domain name; it reads the resolved descriptor. There is NO privileged default domain: the
// binding must be explicit, so a project is never silently driven as the wrong domain.
//
// A domain is bound to a project DETERMINISTICALLY at install time: `forge new --domain <name>`
// writes a project lock (PROJECT_LOCK_FILE) into the project. At runtime the spine reads that
// lock as AUTHORITATIVE — an explicit override (env / framework config) that disagrees is
// refused, never silently applied. Resolution when no lock exists: env XENOMOON_DOMAIN ->
// framework .xenomoon.json "domain". If NEITHER is set, resolution THROWS (no fallback).
//
// This module is ADDITIVE (no upstream file owns it), so it never conflicts on an upstream
// pull. The few spine files that consult it are listed in docs/fork/SEAMS.md.
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseJSON } from "../../lib/json.js";
import { frameworkPluginDir } from "./plugin-dirs.js";

/** A project's domain lock, written into the project by install — DISTINCT from the framework's
 *  own `.xenomoon.json` (which lives at the framework root). Committed with the project so the
 *  binding travels. Shape: `{ "domain": "<name>" }`. */
export const PROJECT_LOCK_FILE = ".xenomoon-project.json";

const SELF_DIR = path.dirname(fileURLToPath(import.meta.url)); // ui/server/core
const SELF_FRAMEWORK_DIR = path.join(SELF_DIR, "..", "..", "..");

/**
 * @typedef {Object} DomainDescriptor
 * @property {string} name      the domain's id (matches its domains/<name>/ folder)
 * @property {string} label     human label for UI/CLI copy
 * @property {boolean} populated whether the domain ships pre-baked capabilities (webapp) or
 *           starts empty and learns the project (new domains). Drives whether `doctor`'s
 *           agent/skill/tool checks are hard or informational.
 * @property {{ name: string, projectFile: string }} engine
 *           on-disk project marker + engine/runtime name (package scripts drive the toolchain)
 * @property {{ scenes: string[], scripts: string[], ignore: string[] }} inventory
 *           file extensions the live project inventory scans for, plus directory names to skip
 *           (e.g. node_modules, dist) — dot-dirs are always skipped
 * @property {boolean} materializeIntoProject whether install writes framework working files INTO the
 *           project tree (tools/ library/ x-shared-assets/ .xenomoon/ + a committed lock + .gitignore
 *           rules) — true only for a domain that needs real files at a fixed in-project path (the kind
 *           a binary-backed engine would use; a deferred seam).
 *           Default false: the framework writes nothing into the bound project.
 * @property {string|null} starter starter folder to scaffold (relative to the framework dir),
 *           or null for an install-into-existing domain that never scaffolds
 * @property {string} plugin    capability plugin dir, relative to the framework dir
 * @property {string[]} builders the code-writer agent ids the `builders` skill-audience token
 *           resolves to (skill-scope registry). Empty for domains that declare none.
 * @property {string} orchestrator routing-prompt file, relative to the framework dir
 * @property {Record<string,string>} commands build/verify commands written into the manifest
 * @property {"chrome"} [browser] optional: the browser the domain drives. Only "chrome" is
 *           accepted; absent when the pack does not declare one.
 */

/** Raw parsed domain.json — every leaf is `unknown` until validated. */
/** @typedef {{ name?: unknown, label?: unknown, populated?: unknown, engine?: { name?: unknown, projectFile?: unknown }, inventory?: { scenes?: unknown, scripts?: unknown, ignore?: unknown }, materializeIntoProject?: unknown, formerNames?: unknown, starter?: unknown, plugin?: unknown, builders?: unknown, orchestrator?: unknown, commands?: unknown, browser?: unknown }} RawDomain */

/** @param {unknown} v @returns {boolean} */
const isNonEmptyString = (v) => typeof v === "string" && v.length > 0;
/** @param {unknown} v @param {string} fallback @returns {string} */
const strOr = (v, fallback) => (typeof v === "string" && v ? v : fallback);
/** A plain object (commands map) or absent — rejects arrays/primitives. @param {unknown} v @returns {boolean} */
const isObjectOrAbsent = (v) => v == null || (typeof v === "object" && !Array.isArray(v));
/** An optional string[] domain field, normalized to an array (empty if absent/invalid).
 *  @param {unknown} v @returns {string[]} */
const strArrayOr = (v) => (Array.isArray(v) ? /** @type {string[]} */ (v) : []);
/** The optional `browser` field: absent, or the one accepted value "chrome".
 *  @param {unknown} v @returns {boolean} */
const isBrowserOrAbsent = (v) => v === undefined || v === "chrome";
/** The `browser` entry to spread into the descriptor: `{ browser: "chrome" }`, or nothing when
 *  absent (no key at all). @param {unknown} v @returns {{ browser?: "chrome" }} */
const browserEntry = (v) => (v === "chrome" ? { browser: "chrome" } : {});

/** Read a `domain` string from a JSON file, or null if the file/key is absent or invalid.
 *  @param {string} file @returns {string|null} */
function readDomainKey(file) {
  try {
    const saved = /** @type {{ domain?: unknown }} */ (parseJSON(readFileSync(file, "utf8")));
    const d = saved?.domain;
    return typeof d === "string" && d ? d : null;
  } catch {
    return null;
  }
}

/** Validate parsed domain.json and return the normalized descriptor. Throws listing every
 *  missing/invalid field at once. @param {RawDomain} raw @param {string} name
 *  @returns {DomainDescriptor} */
function normalizeDescriptor(raw, name) {
  const engineName = raw.engine?.name;
  const projectFile = raw.engine?.projectFile;
  const inv = /** @type {{ scenes?: unknown, scripts?: unknown, ignore?: unknown }} */ (
    raw.inventory ?? {}
  );
  const scenes = inv.scenes;
  const scripts = inv.scripts;
  const ignore = inv.ignore;
  const starter = raw.starter;
  const plugin = raw.plugin;
  const builders = raw.builders;
  const orchestrator = raw.orchestrator;
  const commands = raw.commands;

  const errs = [];
  if (!isNonEmptyString(engineName)) errs.push("engine.name");
  if (!isNonEmptyString(projectFile)) errs.push("engine.projectFile");
  if (!Array.isArray(scenes)) errs.push("inventory.scenes[]");
  if (!Array.isArray(scripts)) errs.push("inventory.scripts[]");
  if (!isNonEmptyString(plugin)) errs.push("plugin");
  if (!isNonEmptyString(orchestrator)) errs.push("orchestrator");
  if (!isObjectOrAbsent(commands)) errs.push("commands (object)");
  if (!isBrowserOrAbsent(raw.browser)) errs.push('browser ("chrome")');
  if (errs.length) {
    throw new Error(`domain "${name}": domain.json missing/invalid fields: ${errs.join(", ")}`);
  }

  return {
    name: strOr(raw.name, name),
    label: strOr(raw.label, name.charAt(0).toUpperCase() + name.slice(1)),
    // Empty (learning) domains default to NOT populated; only a domain that ships pre-baked
    // capabilities (webapp) declares populated:true and so stays under doctor's hard checks.
    populated: raw.populated === true,
    engine: {
      name: /** @type {string} */ (engineName),
      projectFile: /** @type {string} */ (projectFile),
    },
    inventory: {
      scenes: /** @type {string[]} */ (scenes),
      scripts: /** @type {string[]} */ (scripts),
      // Optional: directory names the inventory scan skips (e.g. node_modules). Defaults to none,
      // preserving a whole-tree scan.
      ignore: strArrayOr(ignore),
    },
    // Optional: a domain that only installs into existing projects (e.g. app) declares no starter.
    starter: isNonEmptyString(starter) ? /** @type {string} */ (starter) : null,
    plugin: /** @type {string} */ (plugin),
    // Optional: the code-writer agent ids the `builders` skill-audience token resolves to. Lives in
    // the domain pack so skill scoping is per-domain, not hardcoded to one domain's builders in the spine.
    builders: strArrayOr(builders),
    orchestrator: /** @type {string} */ (orchestrator),
    commands: /** @type {Record<string,string>} */ (commands ?? {}),
    // Optional: write framework working files INTO the project tree? Default false (agnostic) — only
    // a domain that needs real files at a fixed in-project path (a deferred seam) opts in with true.
    materializeIntoProject: raw.materializeIntoProject === true,
    // Optional: the browser the domain drives. Absent stays absent (no key), so a pack that does not
    // declare one bakes exactly the descriptor it baked before.
    ...browserEntry(raw.browser),
  };
}

/** Read a project's locked domain (PROJECT_LOCK_FILE), or null if unlocked/absent.
 *  @param {string} projectDir @returns {string|null} */
export function readProjectLock(projectDir) {
  return readDomainKey(path.join(projectDir, PROJECT_LOCK_FILE));
}

/** Write/refresh a project's domain lock (deterministic, install-time). The lock is the project's
 *  binding to a domain; the spine reads it as authoritative thereafter.
 *  @param {string} projectDir @param {string} domain */
export function writeProjectLock(projectDir, domain) {
  writeFileSync(
    path.join(projectDir, PROJECT_LOCK_FILE),
    JSON.stringify({ domain }, null, 2) + "\n",
  );
}

/** The domain a caller explicitly REQUESTED (an override), or null — env XENOMOON_DOMAIN, then the
 *  framework's own `.xenomoon.json` `domain`. Absence is null (NOT the default).
 *  @param {string} frameworkDir @param {NodeJS.ProcessEnv} env @returns {string|null} */
function readRequestedDomain(frameworkDir, env) {
  if (env.XENOMOON_DOMAIN) return env.XENOMOON_DOMAIN;
  return readDomainKey(path.join(frameworkDir, ".xenomoon.json"));
}

/** Names of the available domain packs (immediate subdirs of domains/). @param {string} [frameworkDir]
 *  @returns {string[]} */
export function availableDomains(frameworkDir = SELF_FRAMEWORK_DIR) {
  const domainsDir = path.join(frameworkDir, "domains");
  return existsSync(domainsDir)
    ? readdirSync(domainsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
    : [];
}

/** Map a possibly-OLD pack name onto the pack that now carries it.
 *
 * A bound clone bakes the pack NAME into `.xenomoon.json`. Rename the pack directory and every one
 * of those clones breaks: `loadDomain` throws before anything else runs, so `xenomoon update` dies
 * and the clone cannot even pull the fix. That happened for real — `expo` → `expoapp` left this
 * install unable to update, repaired only by hand-editing the config.
 *
 * So a renamed pack carries its own history: `"formerNames": ["expo"]` in its `domain.json`. The
 * pack states the fact (it is the only thing that knows), and any clone bound to the old name
 * resolves on its next run. Unknown name and no claimant → the original error, which now says how
 * to record a rename.
 * @param {string} name @param {string} frameworkDir @returns {string} the current pack directory */
export function resolvePackDir(name, frameworkDir = SELF_FRAMEWORK_DIR) {
  const domainsDir = path.join(frameworkDir, "domains");
  const live = new Set(
    availableDomains(frameworkDir).filter((d) =>
      existsSync(path.join(domainsDir, d, "domain.json")),
    ),
  );

  // Index every claim first, so the result never depends on readdir order and conflicts are
  // reported instead of silently picked. Both conflicts below are AUTHORING bugs: they must fail
  // loudly, because the alternative is a clone quietly bound to the wrong pack — and then the
  // healed binding is written back, making the mistake permanent.
  /** @type {Map<string, string[]>} */
  const claims = new Map();
  for (const dir of live) {
    /** @type {unknown[]} */
    let former;
    try {
      const raw = /** @type {{ formerNames?: unknown }} */ (
        parseJSON(readFileSync(path.join(domainsDir, dir, "domain.json"), "utf8"))
      );
      former = Array.isArray(raw.formerNames) ? raw.formerNames : [];
    } catch {
      continue; // a malformed pack is loadDomain's error to raise, not this function's
    }
    for (const old of former)
      if (typeof old === "string" && old) claims.set(old, [...(claims.get(old) ?? []), dir]);
  }

  for (const [old, dirs] of claims) {
    if (dirs.length > 1)
      throw new Error(
        `domain packs ${dirs.map((d) => `"${d}"`).join(" and ")} both claim the former name ` +
          `"${old}" — a clone bound to it cannot be migrated unambiguously. Exactly one pack may ` +
          "claim a former name.",
      );
    if (live.has(old))
      throw new Error(
        `domain pack "${dirs[0]}" claims the former name "${old}", but domains/${old}/ still ` +
          "exists. While both are present a bound clone keeps loading the OLD pack and never " +
          "migrates — then it silently switches the day the old directory is deleted. Remove the " +
          "old pack before claiming its name.",
      );
  }

  if (live.has(name)) return name;
  return claims.get(name)?.[0] ?? name;
}

/** Resolve the active domain NAME for a project. The project's lock is AUTHORITATIVE; an explicit
 *  override that disagrees is REFUSED (no silent override). There is NO default: with neither a lock
 *  nor an override, resolution THROWS — a project is never silently driven as some fallback domain.
 *  `opts.requested` (the `domain` of the project's entry in the framework's `projects` map) is the
 *  requested name when given, ahead of env and the root `domain`; `opts.env` replaces process.env.
 *  @param {string} projectDir @param {string} [frameworkDir]
 *  @param {{ requested?: string | null, env?: NodeJS.ProcessEnv }} [opts] @returns {string} */
export function resolveDomainName(projectDir, frameworkDir = SELF_FRAMEWORK_DIR, opts = {}) {
  const locked = readProjectLock(projectDir);
  const requested = opts.requested ?? readRequestedDomain(frameworkDir, opts.env ?? process.env);
  // Compare CANONICAL names. The two sides can legitimately disagree by rename alone — the update
  // path heals the framework config while the project's lock still holds the old name — and a
  // string compare would then refuse to start a project that is bound to exactly the same pack.
  const same =
    locked &&
    requested &&
    resolvePackDir(locked, frameworkDir) === resolvePackDir(requested, frameworkDir);
  if (locked && requested && !same) {
    throw new Error(
      `domain mismatch: this project is locked to "${locked}" but "${requested}" was requested ` +
        `(via its entry in .xenomoon.json, env XENOMOON_DOMAIN or the root "domain"). The project lock wins — drop the override, or ` +
        `re-install the project for "${requested}".`,
    );
  }
  const name = locked ?? requested;
  if (!name) {
    const avail = availableDomains(frameworkDir);
    throw new Error(
      `no domain bound for ${projectDir}: set "domain" in the framework's .xenomoon.json, pass ` +
        "XENOMOON_DOMAIN, or install with `forge new --domain <name>`" +
        (avail.length ? ` (available: ${avail.join(", ")})` : ""),
    );
  }
  return name;
}

/** Load + validate a domain descriptor from domains/<name>/domain.json. Throws a clear error
 *  (listing available domains) if it's missing or malformed — a bad domain selection should fail
 *  loudly at startup, never silently fall back to another domain.
 *  @param {string} name @param {string} [frameworkDir] @returns {DomainDescriptor} */
export function loadDomain(name, frameworkDir = SELF_FRAMEWORK_DIR) {
  const resolved = resolvePackDir(name, frameworkDir);
  const file = path.join(frameworkDir, "domains", resolved, "domain.json");
  if (!existsSync(file)) {
    const available = availableDomains(frameworkDir);
    throw new Error(
      `domain "${name}": no descriptor at ${path.relative(frameworkDir, file)}` +
        (available.length ? ` (available: ${available.join(", ")})` : "") +
        ". If this pack was RENAMED, add the old name to the new pack's `formerNames` in its " +
        "domain.json — every clone bound to the old name then migrates on its next update.",
    );
  }
  name = resolved;
  let raw;
  try {
    raw = /** @type {RawDomain} */ (parseJSON(readFileSync(file, "utf8")));
  } catch (e) {
    throw new Error(`domain "${name}": invalid domain.json`, { cause: e });
  }
  return normalizeDescriptor(raw, name);
}

/** Convenience: resolve the active domain for a project and load its descriptor in one call.
 *  @param {string} projectDir @param {string} [frameworkDir] @returns {DomainDescriptor} */
export function resolveActiveDomain(projectDir, frameworkDir = SELF_FRAMEWORK_DIR) {
  return loadDomain(resolveDomainName(projectDir, frameworkDir), frameworkDir);
}

/** Resolve the CLAUDE.md "project facts" template install seeds into a freshly-bound project: the
 *  active domain's own template (`domains/<name>/templates/CLAUDE.md`) if the pack ships one, else the
 *  CORE neutral baseline (`plugin/templates/CLAUDE.md`). Returns an absolute path, or null if neither
 *  exists. The seam again: install reads the per-domain template through this instead of hardcoding a
 *  single domain's. @param {string} name @param {string} [frameworkDir] @returns {string|null} */
export function resolveProjectTemplate(name, frameworkDir = SELF_FRAMEWORK_DIR) {
  const domainTpl = path.join(frameworkDir, "domains", name, "templates", "CLAUDE.md");
  if (existsSync(domainTpl)) return domainTpl;
  const coreTpl = path.join(frameworkPluginDir(frameworkDir), "templates", "CLAUDE.md");
  return existsSync(coreTpl) ? coreTpl : null;
}
