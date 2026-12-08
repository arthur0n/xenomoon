// A project's domain, decided per project so one framework copy serves projects of several
// domains. Pure: it never imports config.js, it only reads files (the framework's .xenomoon.json,
// the project lock, domains/<name>/domain.json).
import path from "node:path";
import { entryForDir, readInstallConfig } from "../cli/project-entry.js";
import { loadDomain, resolveDomainName, resolvePackDir } from "./domain-resolver.js";

/** @typedef {import("./domain-resolver.js").DomainDescriptor} DomainDescriptor */
/** @typedef {import("../cli/profiles.js").Profile} Profile */

/** The framework's one capability tree. @param {string} frameworkDir @returns {string} */
export function frameworkPluginDir(frameworkDir) {
  return path.join(frameworkDir, "plugin");
}

/** One domain pack's plugin folder (`domains/<pack>/plugin`). `name` is the pack folder name.
 * @param {string} frameworkDir @param {string} name @returns {string} */
export function domainPluginDirOf(frameworkDir, name) {
  return path.join(frameworkDir, "domains", name, "plugin");
}

/** The `domain` of the `projects` entry whose dir is the folder `projectDir`, or null. Entries
 * without a string dir are skipped, so one bad entry never hides the others.
 * @param {string} frameworkDir @param {string} projectDir @returns {string | null} */
export function entryDomain(frameworkDir, projectDir) {
  const { projects } = readInstallConfig(frameworkDir);
  if (typeof projects !== "object" || projects === null) return null;
  /** @type {Record<string, Profile>} */
  const valid = {};
  for (const [name, p] of Object.entries(/** @type {Record<string, unknown>} */ (projects))) {
    const entry = /** @type {{ dir?: unknown } | null} */ (typeof p === "object" ? p : null);
    if (typeof entry?.dir === "string" && entry.dir) valid[name] = /** @type {Profile} */ (entry);
  }
  const d = entryForDir(valid, projectDir, frameworkDir)?.entry.domain;
  return typeof d === "string" && d ? d : null;
}

/** Resolve the domain of the project at `projectDir`. The name is the `domain` of its entry in the
 * framework's `projects` map; without one, the project lock, then env XENOMOON_DOMAIN, then the
 * root `domain`. A project lock that disagrees with the requested name is refused (throws). The
 * descriptor is always read from domains/<name>/domain.json.
 * @param {{ frameworkDir: string, projectDir: string, env?: NodeJS.ProcessEnv }} args
 * @returns {{ name: string, descriptor: DomainDescriptor, frameworkPluginDir: string, domainPluginDir: string }} */
export function resolveProjectDomain({ frameworkDir, projectDir, env = process.env }) {
  const requested = entryDomain(frameworkDir, projectDir);
  const name = resolveDomainName(projectDir, frameworkDir, { requested, env });
  const descriptor = loadDomain(name, frameworkDir);
  const packDir = resolvePackDir(name, frameworkDir);
  return {
    name: packDir,
    descriptor,
    frameworkPluginDir: frameworkPluginDir(frameworkDir),
    domainPluginDir: domainPluginDirOf(frameworkDir, packDir),
  };
}
