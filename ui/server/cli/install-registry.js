// The machine's index of framework installs — the one piece of state that CANNOT be repo-local.
//
// npm exposes a SINGLE global `xenomoon` bin, and every install `npm link`s the same package name,
// so the newest `xenomoon install` silently takes the name from every earlier one. A conflict that
// lives in a machine-global namespace cannot be arbitrated by state inside any one install: from
// `~/ws/alpha` there is nothing in the filesystem that says which install drives it. This registry
// is that missing map, so the global bin degrades to a pure dispatcher and "who linked last" stops
// deciding anything.
//
// It is a CACHE, never truth: every read re-validates each install directory and prunes the ones
// that are gone, so a deleted or moved install self-heals instead of rotting. A missing or
// unwritable registry (CI, read-only home, a pre-registry install) is not an error — resolution
// degrades to cwd + the caller's fallback. Nothing here ever blocks a verb from running.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { parseJSON } from "../../lib/json.js";
import { withFileLock } from "../../lib/file-lock.js";
import { projectAt, projectsOf, projectsOfInstalls } from "./profiles.js";

/** Registry location. XENOMOON_REGISTRY overrides it so tests and CI never touch a real home. */
export const REGISTRY_FILE =
  process.env.XENOMOON_REGISTRY ?? path.join(homedir(), ".xenomoon", "installs.json");

/** This package's name in package.json — the marker that a directory IS an install.
 * It matches the `xenomoon` bin on purpose: npm resolves `npx github:arthur0n/xenomoon` by
 * looking for the bin named after the package, and a package with several bins and no such
 * match cannot be executed at all. */
const PKG_NAME = "xenomoon";

/** The pre-rename name. Installs created before it still carry it, and they are still
 * installs — dropping it would strand every existing one from findInstallRoot, which is what
 * server ownership and `xenomoon <verb>` targeting both walk. Delete once none remain. */
const LEGACY_PKG_NAME = "xenomoon-forge";

/** Whether `dir` is a framework install (its package.json names this package).
 * @param {string} dir @returns {boolean} */
export function isInstallDir(dir) {
  try {
    const pkg = path.join(dir, "package.json");
    if (!existsSync(pkg)) return false;
    const meta = /** @type {{ name?: string }} */ (parseJSON(readFileSync(pkg, "utf8")));
    return meta.name === PKG_NAME || meta.name === LEGACY_PKG_NAME;
  } catch {
    return false;
  }
}

/** Nearest ancestor of `from` that is an install, or null when outside one.
 * @param {string} from @returns {string|null} */
export function findInstallRoot(from) {
  for (let dir = path.resolve(from); ;) {
    if (isInstallDir(dir)) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/**
 * @typedef {{ ok: true, installs: Record<string, string|null> }
 *   | { ok: false, reason: string }} RegistryParse
 */

/** Validate registry file text against `{ version: 1, installs: { [dir]: string|null } }`.
 * Pure and total: a bad shape is an `ok:false` with a one-line reason naming the field.
 * @param {string} text @returns {RegistryParse} */
export function parseRegistry(text) {
  /** @type {unknown} */
  let data;
  try {
    data = parseJSON(text);
  } catch {
    return { ok: false, reason: "invalid JSON" };
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { ok: false, reason: "root is not an object" };
  }
  const { version, installs } = /** @type {{ version?: unknown, installs?: unknown }} */ (data);
  if (version !== 1) return { ok: false, reason: "version is missing or not 1" };
  if (typeof installs !== "object" || installs === null || Array.isArray(installs)) {
    return { ok: false, reason: "installs is missing or not an object" };
  }
  for (const [dir, project] of Object.entries(installs)) {
    if (project !== null && typeof project !== "string") {
      return { ok: false, reason: `installs["${dir}"] is neither a string nor null` };
    }
  }
  return { ok: true, installs: /** @type {Record<string, string|null>} */ (installs) };
}

/** The registry file's installs, the vanished ones left out; null when it cannot be read.
 * No lock: the entry points below take it. @returns {{ live: Record<string, string|null>, pruned: boolean } | null} */
function loadLive() {
  /** @type {Record<string, string|null>} */
  let raw;
  try {
    const data = /** @type {{ installs?: Record<string, string|null> }} */ (
      parseJSON(readFileSync(REGISTRY_FILE, "utf8"))
    );
    raw = data.installs ?? {};
  } catch {
    return null;
  }
  /** @type {Record<string, string|null>} */
  const live = {};
  for (const [install, project] of Object.entries(raw)) {
    if (isInstallDir(install)) live[install] = project;
  }
  return { live, pruned: Object.keys(live).length !== Object.keys(raw).length };
}

/** Run `fn` under the registry lock (#87). Best-effort: a lock not had (timeout, read-only
 * home) or a throw gives null, never an error. @template T @param {() => T} fn @returns {T | null} */
function underRegistryLock(fn) {
  try {
    return withFileLock(REGISTRY_FILE, fn);
  } catch {
    return null;
  }
}

/** The registry as { installDir: projectDir|null }, with vanished installs pruned. Any read
 * problem yields {} — an unreadable registry must never break a verb. `repair: false` (the
 * health check's --read-only) leaves the file as it is: the vanished installs are only left out.
 * @param {{ repair?: boolean }} [opts] @returns {Record<string, string|null>} */
export function readRegistry({ repair = true } = {}) {
  const first = loadLive();
  if (!first) return {};
  // Self-heal: rewrite only when entries actually disappeared, so reads stay side-effect-free
  // and lock-free in the common case. The rewrite reads again under the lock, so a registration
  // made meanwhile is kept; a read-only home never turns into a visible failure.
  if (!first.pruned || !repair) return first.live;
  const healed = underRegistryLock(() => {
    const again = loadLive();
    if (again?.pruned) writeRegistry(again.live);
    return again?.live ?? {};
  });
  return healed ?? first.live;
}

/** Persist the map (best-effort — a read-only home is a silent no-op). No lock: callers hold it.
 * @param {Record<string, string|null>} installs @returns {boolean} whether it was written */
function writeRegistry(installs) {
  try {
    mkdirSync(path.dirname(REGISTRY_FILE), { recursive: true });
    writeFileSync(REGISTRY_FILE, JSON.stringify({ version: 1, installs }, null, 2) + "\n");
    return true;
  } catch {
    return false; /* unwritable home — resolution still works from cwd */
  }
}

/** The registry value an install gets when it registers. The registry lists installs, not
 * projects (#65): once the install's `projects` map lists a project, the value is null and any
 * old project string is dropped. An install with no map (made before it existed) keeps its old
 * value, or takes `projectDir` when one is given, because the name guards still read it.
 * @param {string|null|undefined} old the current value, undefined when not registered
 * @param {boolean} hasProjects whether the install's `projects` map lists at least one project
 * @param {string|null} [projectDir] legacy: the project a caller still passes
 * @returns {string|null} */
export function registryValue(old, hasProjects, projectDir = null) {
  if (hasProjects) return null;
  if (projectDir) return path.resolve(projectDir);
  return old ?? null;
}

/** Record (or refresh) an install. Called by doctor, which `npm run install-project` (new.js)
 * runs as its last step. The value follows `registryValue`. Reads, prunes and writes under one
 * lock (#87), so two installs registering at once both stay listed; best-effort, never throws.
 * Returns whether the file was written (false: not an install, no lock, or not writable).
 * @param {string} installDir @param {string|null} [projectDir] legacy, see registryValue
 * @returns {boolean} */
export function registerInstall(installDir, projectDir = null) {
  const install = path.resolve(installDir);
  if (!isInstallDir(install)) return false;
  const hasProjects = projectsOf(install).length > 0;
  const written = underRegistryLock(() => {
    const installs = loadLive()?.live ?? {};
    installs[install] = registryValue(installs[install], hasProjects, projectDir);
    return writeRegistry(installs);
  });
  return written === true;
}

/**
 * @typedef {object} Resolution
 * @property {string|null} root      the install a verb should act on; null when ambiguous
 * @property {string} how            short reason, printed so resolution is never invisible
 * @property {Array<[string, string|null]>} [candidates]  install→project, when ambiguous
 * @property {import("./profiles.js").ProjectEntry} [project]  the project cwd stands in, when
 *   the install was found through an install's `projects` map
 */

/**
 * @typedef {object} ResolveDeps
 * @property {() => Record<string, string|null>} [registry]  the installs map (keys only matter)
 * @property {(file: string) => string} [readFile]  reads each install's .xenomoon.json
 */

/** Decide which install a verb acts on. Order: explicit override → the install you are standing
 * in → the project you are standing in, found in each registered install's `projects` map (the
 * registry VALUE is ignored) → the only install on the machine → ambiguous.
 * Ambiguity is deliberately an ERROR rather than a guess: silently picking the linked install is
 * the exact bug this module exists to kill.
 * @param {string} cwd @param {string} fallbackRoot the CLI's own install (bare npx / no registry)
 * @param {string|null} [override] --install=<path> or XENOMOON_INSTALL
 * @param {ResolveDeps} [deps]
 * @returns {Resolution} */
export function resolveInstall(cwd, fallbackRoot, override = null, deps = {}) {
  if (override) {
    const root = path.resolve(override);
    if (!isInstallDir(root)) return { root: null, how: `not an install: ${root}`, candidates: [] };
    return { root, how: "explicit --install" };
  }
  const inside = findInstallRoot(cwd);
  if (inside) return { root: inside, how: "cwd is inside this install" };

  const installs = (deps.registry ?? readRegistry)();
  const entries = Object.entries(installs);
  // Standing in a project (or below it) of some install's `projects` map — the deepest project
  // dir wins; one folder listed by two installs is refused, never picked.
  const { match, ambiguous } = projectAt(cwd, projectsOfInstalls(installs, deps));
  if (match) {
    return { root: match.install, how: `cwd is project "${match.name}"`, project: match };
  }
  const [first] = ambiguous;
  if (first) {
    return {
      root: null,
      how: `ambiguous: ${first.dir} is a project of ${ambiguous.length} installs`,
      candidates: ambiguous.map((p) => [p.install, p.dir]),
    };
  }

  const only = entries.length === 1 ? entries[0] : undefined;
  if (only) return { root: only[0], how: "the only registered install" };
  // Empty registry: pre-registry installs and bare `npx github:arthur0n/xenomoon` still work.
  if (entries.length === 0) return { root: fallbackRoot, how: "linked CLI — nothing registered" };
  return { root: null, how: "ambiguous", candidates: entries };
}
