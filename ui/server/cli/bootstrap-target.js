// Which framework copy `xenomoon install` (bootstrap.js) adds a project to (#65, #146): one copy
// per machine serves projects of every domain, and a project is an entry of that copy, never a
// clone of its own. The decision
// is pure (`bootstrapTarget`); `describeInstalls` and `describeFolder` are the only file reads,
// and they feed it. Dependency-free like bootstrap.js: nothing here imports config.js.
import { lstatSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { isInstallDir } from "./install-registry.js";
import { projectDomains, readInstallConfig } from "./project-entry.js";

/** @typedef {{ dir: string, domain: string | null }} KnownInstall */
/** What the folder a new install would take holds today.
 * @typedef {{ kind: "absent" | "empty" | "other" }
 *   | { kind: "install", domain: string | null }
 *   | { kind: "unreadable", code: string }} Folder */
/** @typedef {{ use: string }
 *   | { create: string, reuse: boolean }
 *   | { refuse: string[] }} Target */

/** Flags that take a value, as `--flag=value` or `--flag value` (new.js accepts both). */
const VALUE_FLAGS = ["--domain", "--name", "--port", "--install"];

/** bootstrap.js's arguments: an optional project folder (the first positional), --install, and
 * every other flag forwarded to install-project as given (--domain is also read here).
 * @param {string[]} args
 * @returns {{ projectArg: string | null, installArg: string | null, domainArg: string | null,
 *   forwarded: string[] }} */
export function parseBootstrapArgs(args) {
  /** @type {{ projectArg: string | null, installArg: string | null, domainArg: string | null,
   *   forwarded: string[] }} */
  const out = { projectArg: null, installArg: null, domainArg: null, forwarded: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (!a.startsWith("--")) {
      if (out.projectArg === null) out.projectArg = a;
      else out.forwarded.push(a);
      continue;
    }
    const eq = a.indexOf("=");
    const key = eq === -1 ? a : a.slice(0, eq);
    const takesNext = eq === -1 && VALUE_FLAGS.includes(key);
    const value = eq !== -1 ? a.slice(eq + 1) : takesNext ? (args[++i] ?? null) : null;
    if (key === "--install") {
      out.installArg = value;
      continue;
    }
    if (key === "--domain") out.domainArg = value;
    out.forwarded.push(a, ...(takesNext && value !== null ? [value] : []));
  }
  return out;
}

/** The folder a new framework copy takes: `framework`, in the directory bootstrap runs in.
 * @param {string} cwd @returns {string} */
export function installFolder(cwd) {
  return path.resolve(cwd, "framework");
}

/** The domain an install holds, or null: the domain of its first `projects` entry (an entry
 * without one takes the root `domain` an older install wrote). An install with no project entry —
 * fresh, or a first run that stopped half-way — holds none (#146: no descriptor is baked any more).
 * @param {Record<string, unknown>} cfg @returns {string | null} */
export function heldDomain(cfg) {
  const p = cfg.projects;
  const has = typeof p === "object" && p !== null && Object.keys(p).length > 0;
  return has ? (projectDomains(cfg)[0] ?? null) : null;
}

/** Each registered dir that is still an install, with its held domain (heldDomain; null for a
 * half-finished one with no project entry yet). A dir that is gone or no longer an install is left
 * out: it is not a copy a project can join.
 * @param {string[]} dirs @returns {KnownInstall[]} */
export function describeInstalls(dirs) {
  return dirs
    .filter((dir) => isInstallDir(dir))
    .map((dir) => ({ dir, domain: heldDomain(readInstallConfig(dir)) }));
}

/** What `dir` holds. Never throws: anything that is not a directory (a regular file, a socket…)
 * is "other" — not an install and not empty, so a clone never goes over it; a path that exists
 * (a broken symlink included) but whose stat or listing fails is "unreadable" with the error code.
 * @param {string} dir @returns {Folder} */
export function describeFolder(dir) {
  try {
    lstatSync(dir);
  } catch (err) {
    if (codeOf(err) === "ENOENT") return { kind: "absent" };
    return { kind: "unreadable", code: codeOf(err) };
  }
  try {
    if (!statSync(dir).isDirectory()) return { kind: "other" };
    if (isInstallDir(dir)) return { kind: "install", domain: heldDomain(readInstallConfig(dir)) };
    return readdirSync(dir).length === 0 ? { kind: "empty" } : { kind: "other" };
  } catch (err) {
    return { kind: "unreadable", code: codeOf(err) };
  }
}

/** A filesystem error's code, or "unknown error". @param {unknown} err @returns {string} */
function codeOf(err) {
  const code = /** @type {{ code?: unknown } | null} */ (err)?.code;
  return typeof code === "string" ? code : "unknown error";
}

/** @param {KnownInstall[]} list @returns {string[]} */
const listed = (list) => list.map((i) => `  ${i.dir}  (${i.domain ?? "no project yet"})`);

/** A new framework copy at `dir`, given what `dir` holds today: an install already there (of any
 * domain) is reused, never cloned over.
 * @param {string} dir @param {Folder} folder @returns {Target} */
function createAt(dir, folder) {
  if (folder.kind === "absent" || folder.kind === "empty") return { create: dir, reuse: false };
  if (folder.kind === "install") return { create: dir, reuse: true };
  const what =
    folder.kind === "unreadable"
      ? `cannot be read (${folder.code})`
      : "is not empty and not a xenomoon install";
  return {
    refuse: [
      `✗ ${dir} ${what}; a new framework copy would go there.`,
      `  Move that folder, or run from another directory.`,
    ],
  };
}

/**
 * @typedef {object} TargetInput
 * @property {string | null} domain    the chosen domain (canonical), null when none was given
 * @property {KnownInstall[]} installs every registered framework copy (describeInstalls)
 * @property {string} project          the project dir (for the messages)
 * @property {string} folder           where a new copy would go (installFolder)
 * @property {() => Folder} existing   what that folder holds today — called only when no
 *   registered copy decides it, so an irrelevant folder is never read
 * @property {string[]} [known]        the domains this package ships; empty = do not check
 * @property {boolean} [interactive]   a terminal can answer install-project's domain question
 */

/** Decide, whatever the domain: one registered copy → add the project to it; none → create the
 * one copy; several → refuse and list them. Never a copy picked by guess, never a clone over a
 * folder that is something else.
 * @param {TargetInput} input @returns {Target} */
export function bootstrapTarget(input) {
  const { domain, installs, project, folder, existing, known = [], interactive = false } = input;
  const [only] = installs;
  if (only && installs.length === 1) return { use: only.dir };
  if (installs.length > 1) {
    return {
      refuse: [
        `✗ ${installs.length} framework copies are registered on this machine; one is expected:`,
        ...listed(installs),
        `  Say which: xenomoon install ${project} --install=<path>`,
      ],
    };
  }
  if (domain && known.length > 0 && !known.includes(domain)) {
    return { refuse: [`✗ unknown domain "${domain}" (available: ${known.join(", ")}).`] };
  }
  if (!domain && !interactive) {
    // install-project would stop on the missing domain after the clone; stop before it.
    return {
      refuse: [
        `✗ no domain given and no terminal to ask it; the new project needs one.`,
        `  Pass --domain=<name>${known.length ? ` (available: ${known.join(", ")})` : ""}, e.g. xenomoon install ${project} --domain=${known[0] ?? "webapp"}`,
      ],
    };
  }
  return createAt(folder, existing());
}

/** The copy named explicitly (--install=<path> or XENOMOON_INSTALL), for any domain, or a refusal.
 * @param {string} dir @param {Folder} folder @returns {Target} */
export function explicitTarget(dir, folder) {
  if (folder.kind !== "install") return { refuse: [`✗ not a xenomoon install: ${dir}`] };
  return { use: dir };
}
