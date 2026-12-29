// Every project name this machine could leak into the framework.
//
// The contamination gates derived their forbidden terms from the ONE bound project. The trunk
// binds no project, so the term list was empty and the gates passed by having nothing to look
// for — blind in exactly the tree where framework code is written. A real project name reached
// a committed test that way, and `npm run validate` was green the whole time.
//
// So the terms come from the install REGISTRY as well: every install on this machine lists the
// projects it drives (its `projects` map), which is precisely the set of names an author might
// type by accident.
// Machine-local and uncommitted, so nothing project-specific enters the repo.
import path from "node:path";
import { readFileSync, existsSync } from "node:fs";
import { parseJSON } from "../../lib/json.js";
import { salvageProfiles } from "./profiles.js";
import { loadDenylist } from "./denylist.js";
import {
  denylistFor,
  businessTermsFor,
  isFrameworkProject,
  isUsableTerm,
  namesFor,
} from "../features/promotions/contamination.js";

// The one term rule and the one name reader live in contamination.js (#86); re-exported here.
export { isUsableTerm, namesFor };

/** Every project directory ONE install serves: each entry of its `projects` map, plus the root
 * `projectDir` of a single-project install when the file still carries one. The one reader of
 * `.xenomoon.json` the name guards share (gen-contamination.js, check-spine-agnostic.sh,
 * knownProjectTerms). A name guard must not go blind because of launch metadata (#65): every
 * dir that is itself a non-empty string counts even when another field of the file is invalid
 * (profiles.js salvageProfiles). A missing file, invalid JSON or a non-object root gives [].
 * @param {string} installDir
 * @param {{ readFile?: (file: string) => string }} [deps]
 * @returns {string[]} unique, in map order then the root dir */
export function installProjectDirs(installDir, deps = {}) {
  const trusted = salvageProfiles(installDir, deps);
  if (!trusted) return [];
  const dirs = trusted.entries.flatMap((e) => (e.dir === null ? [] : [e.dir]));
  if (trusted.projectDir) dirs.push(trusted.projectDir);
  return [...new Set(dirs)];
}

/** The contamination terms of ONE install: the union over all its project dirs of
 * `denylistFor` (proper nouns) and `businessTermsFor` (verbatim fact lines), deduplicated.
 * No project → both empty, and the caller's universal signals still run.
 * @param {string} installDir
 * @param {{ readFile?: (file: string) => string }} [deps]
 * @returns {{ denylist: string[], businessTerms: string[] }} */
export function installTerms(installDir, deps = {}) {
  const dirs = installProjectDirs(installDir, deps);
  return {
    denylist: [...new Set(dirs.flatMap(denylistFor))],
    businessTerms: [...new Set(dirs.flatMap(businessTermsFor))],
  };
}

/** The lowercased profile names (`projects` map keys) of ONE install, except the alias of an entry
 * whose dir is a clone of the framework itself (isFrameworkProject, #166).
 * @param {string} installDir @param {{ readFile?: (file: string) => string }} deps
 * @returns {string[]} */
function aliasesOf(installDir, deps) {
  return (salvageProfiles(installDir, deps)?.entries ?? [])
    .filter((e) => e.dir === null || !isFrameworkProject(e.dir))
    .map((e) => e.name.toLowerCase());
}

/** Project terms from every project of every install this machine has registered, plus an
 * explicitly bound one. Each registry KEY is an install; its `.xenomoon.json` lists the projects
 * (installProjectDirs). A registry VALUE that is a string (an install registered before the map
 * existed) still contributes. A profile NAME (the `projects` map key) is a term too, under the
 * same isUsableTerm rule: a project is known by its alias as much as by its folder.
 *
 * An install whose directory is gone still counts through its registry value: its name is
 * exactly as leakable as a live one, and the registry entry is the only record that it existed.
 * @param {{ installs?: Record<string, unknown>, boundProjectDir?: string,
 *   readFile?: (file: string) => string }} opts
 * @returns {string[]} sorted, unique, usable */
export function knownProjectTerms({ installs = {}, boundProjectDir = "", readFile } = {}) {
  const deps = readFile ? { readFile } : {};
  /** @type {Set<string>} */
  const dirs = new Set();
  /** @type {string[]} */
  const aliases = [];
  for (const [install, value] of Object.entries(installs)) {
    for (const d of installProjectDirs(install, deps)) dirs.add(d);
    aliases.push(...aliasesOf(install, deps));
    if (typeof value === "string" && value) dirs.add(value);
  }
  if (boundProjectDir) dirs.add(boundProjectDir);
  const projectDirs = [...dirs].filter((d) => !isFrameworkProject(d));
  return [...new Set([...projectDirs.flatMap(namesFor), ...aliases])].filter(isUsableTerm).sort();
}

/** @param {string} f */
const readUtf8 = (f) => readFileSync(f, "utf8");

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/** The JSON object in `file`; null when the file does not exist; throws when it exists and cannot
 * be read, is not JSON or is not an object. @param {string} file
 * @param {(file: string) => string} readFile @returns {Record<string, unknown> | null} */
function strictObject(file, readFile) {
  /** @type {string} */
  let text;
  try {
    text = readFile(file);
  } catch (e) {
    if (/** @type {{ code?: unknown }} */ (e)?.code === "ENOENT") return null;
    throw e;
  }
  const v = /** @type {unknown} */ (parseJSON(text));
  if (!isObject(v)) throw new Error("not an object");
  return v;
}

/** The registry's install map, {} when the registry does not exist, null when it exists and
 * cannot be read. @param {string} file @param {(file: string) => string} readFile
 * @returns {Record<string, unknown> | null} */
function strictRegistry(file, readFile) {
  try {
    const listed = strictObject(file, readFile)?.installs ?? {};
    return isObject(listed) ? listed : null;
  } catch {
    return null;
  }
}

/** @typedef {{ terms: string[] } | { unreadable: string }} StrictTerms */

/** Every known project name, read STRICTLY (#239): the install registry, each install's
 * `.xenomoon.json` and the local denylist (denylist.js). Unlike readInstallsMap and
 * salvageProfiles, which hide read errors, a list that exists but cannot be read gives
 * `{ unreadable }` naming which kind of list, never a path or a term. A list that does not exist
 * is fine (it adds nothing). `installs`: installs counted besides the registry's (this checkout).
 * @param {{ registry?: string, installs?: string[], boundProjectDir?: string,
 *   env?: NodeJS.ProcessEnv, readFile?: (file: string) => string }} [opts]
 * @returns {StrictTerms} */
export function strictProjectTerms({
  registry,
  installs = [],
  boundProjectDir = "",
  env = process.env,
  readFile = readUtf8,
} = {}) {
  const target =
    registry ?? env.XENOMOON_REGISTRY ?? path.join(env.HOME ?? "", ".xenomoon", "installs.json");
  const listed = strictRegistry(target, readFile);
  if (!listed) return { unreadable: "the install registry cannot be read" };
  const map = { ...Object.fromEntries(installs.map((i) => [i, null])), ...listed };
  try {
    for (const install of Object.keys(map)) strictObject(path.join(install, ".xenomoon.json"), readFile); // prettier-ignore
  } catch {
    return { unreadable: "an install's .xenomoon.json cannot be read" };
  }
  /** @type {string[]} */
  let denied;
  try {
    denied = loadDenylist(env).terms;
  } catch {
    return { unreadable: "the denylist file cannot be read" };
  }
  const known = knownProjectTerms({ installs: map, boundProjectDir, readFile });
  return { terms: [...new Set([...known, ...denied])].sort() };
}

/** Every project folder of every registered install, for a gate (#202): THROWS when the registry or
 * an install's `.xenomoon.json` exists and cannot be read; one that does not exist adds nothing.
 * @param {NodeJS.ProcessEnv} [env] @returns {string[]} */
export function registeredProjectDirs(env = process.env) {
  const file = env.XENOMOON_REGISTRY ?? path.join(env.HOME ?? "", ".xenomoon", "installs.json");
  const listed = strictRegistry(file, readUtf8);
  if (!listed) throw new Error("the install registry cannot be read");
  const dirs = Object.entries(listed).flatMap(([install, value]) => {
    try {
      strictObject(path.join(install, ".xenomoon.json"), readUtf8);
    } catch {
      throw new Error("an install's .xenomoon.json cannot be read");
    }
    return [...installProjectDirs(install), ...(typeof value === "string" && value ? [value] : [])];
  });
  return [...new Set(dirs)];
}

/** The registry's install→project map, read straight from disk. Empty when absent, so CI —
 * which has no registry and no project names to leak — behaves exactly as before.
 * @param {string} [file] @returns {Record<string, unknown>} */
export function readInstallsMap(file = process.env.XENOMOON_REGISTRY) {
  const target = file ?? path.join(process.env.HOME ?? "", ".xenomoon", "installs.json");
  try {
    if (!existsSync(target)) return {};
    const raw = /** @type {{ installs?: Record<string, unknown> }} */ (
      parseJSON(readFileSync(target, "utf8"))
    );
    return raw.installs ?? {};
  } catch {
    return {};
  }
}
