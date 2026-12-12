// Doctor rows for the hooks (#146). The hooks find the framework through their own root
// (project-policy.mjs FRAMEWORK_DIR: the installer's recorded path, else the copy they run from)
// and import framework modules from it at run time. A renamed module used to leave every hook
// blind while doctor said OK, so doctor resolves the root the way the hooks do, reads the module
// list out of the hook sources themselves (no second hand-kept list to drift), and imports each.
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseJSON } from "../../lib/json.js";
import { shq } from "../../lib/shell.js";
import { frameworkPluginDir } from "../core/plugin-dirs.js";
import { SESSION_SETTINGS_JSON } from "../core/session-settings.js";

/** @typedef {{ ok: boolean, hard: boolean, label: string }} Row */
/** @typedef {{ hook: string, rel: string[] }} HookModule rel: path under the framework root */

const CHAIN = String.raw`((?:"[\w.-]+"\s*,\s*)*"[\w.-]+\.js")`;
const DIRECT = new RegExp(String.raw`import\(\s*path\.join\(\s*[^"]*?,\s*${CHAIN}\s*\)`, "g");
// A local loader: `const load = (...p) => import(path.join(ROOT, "ui", ...p))` or
// `function lib(name) { … import(path.join(ROOT, "ui", "lib", name)) }`; group 2 is its prefix.
const LOADER_TAIL = String.raw`\s*import\(\s*path\.join\(\s*[^",]+,\s*((?:"[\w.-]+"\s*,\s*)*)(?:\.\.\.)?\w+\s*\)`;
const WRAPPERS = [
  new RegExp(String.raw`const\s+(\w+)\s*=\s*\([^)]*\)\s*=>` + LOADER_TAIL, "g"),
  new RegExp(
    String.raw`function\s+(\w+)\s*\([^)]*\)\s*\{(?:(?!function\b|=>)[\s\S]){0,400}?` + LOADER_TAIL,
    "g",
  ),
];

/** The quoted segments of a literal chain. @param {string | undefined} chain @returns {string[]} */
const segments = (chain) => [...(chain ?? "").matchAll(/"([\w.-]+)"/g)].map((m) => m[1] ?? "");

/** Source without comments, so JSDoc type imports and prose never count. @param {string} src */
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\w"'])\/\/.*$/gm, "$1");

/** Framework modules one hook imports through its root, as paths under that root.
 * @param {string} src @returns {string[][]} */
export function modulesInSource(src) {
  const text = code(src);
  const out = [...text.matchAll(DIRECT)].map((m) => segments(m[1]));
  for (const w of WRAPPERS.flatMap((re) => [...text.matchAll(re)])) {
    const call = new RegExp(String.raw`(?<![\w$.])${w[1]}\(\s*${CHAIN}\s*\)`, "g");
    for (const m of text.matchAll(call)) out.push([...segments(w[2]), ...segments(m[1])]);
  }
  return out;
}

/** Every framework module the hooks import, once each, with the first hook that needs it.
 * @param {{ file: string, src: string }[]} hooks @returns {HookModule[]} */
export function hookModules(hooks) {
  /** @type {Map<string, HookModule>} */
  const seen = new Map();
  for (const h of hooks)
    for (const rel of modulesInSource(h.src)) {
      const key = rel.join("/");
      if (!seen.has(key)) seen.set(key, { hook: h.file, rel });
    }
  return [...seen.values()];
}

/** The hook sources of a plugin tree. @param {string} hooksDir */
function readHooks(hooksDir) {
  return readdirSync(hooksDir)
    .filter((f) => f.endsWith(".mjs"))
    .map((file) => ({ file, src: readFileSync(path.join(hooksDir, file), "utf8") }));
}

/** @param {string} p */
function real(p) {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** The hooks' root against doctor's own. @param {string} hookRoot @param {string} ownRoot @returns {Row} */
export function rootRow(hookRoot, ownRoot) {
  const ok = real(hookRoot) === real(ownRoot);
  return {
    ok,
    hard: true,
    label: ok
      ? `hooks resolve the framework root to this install (${ownRoot})`
      : `hooks resolve the framework root to ${hookRoot}, but doctor runs from ${ownRoot} — the hooks load another framework copy; reinstall the plugin from this install`,
  };
}

/** @param {string} file @returns {Promise<unknown>} */
const importFile = (file) => import(pathToFileURL(file).href);

/** The hooks' own specifier: they `import(path.join(FRAMEWORK_DIR, ...))`, a plain path, so a
 * non-absolute root is a bare specifier there. Doctor imports the same string, never a URL it
 * built itself, so it cannot report OK for a module the hooks fail on.
 * @param {string} file @returns {Promise<unknown>} */
const hookImport = (file) => import(file);

/** One hard row per module the hooks cannot load, or one OK row for all of them.
 * @param {string} root @param {HookModule[]} mods
 * @param {(file: string) => Promise<unknown>} [load] @returns {Promise<Row[]>} */
export async function moduleRows(root, mods, load = hookImport) {
  /** @type {Row[]} */
  const bad = [];
  for (const m of mods) {
    const file = path.join(root, ...m.rel);
    const rel = m.rel.join("/");
    if (!existsSync(file)) {
      bad.push({ ok: false, hard: true, label: `hook module missing: ${rel} (imported by plugin hooks/${m.hook}) — that hook cannot run` }); // prettier-ignore
      continue;
    }
    try {
      await load(file);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      bad.push({ ok: false, hard: true, label: `hook module fails to import: ${rel} (imported by plugin hooks/${m.hook}): ${why}` }); // prettier-ignore
    }
  }
  if (bad.length) return bad;
  return [{ ok: true, hard: true, label: `hook modules load (${mods.length} framework modules the hooks import)` }]; // prettier-ignore
}

/** Marketplace installs of the xenomoon plugin: a second copy whose hooks run beside the
 * framework's own. Soft; no file or an unreadable one gives no row.
 * @param {string} [home] @returns {Row[]} */
export function marketplaceRows(home = os.homedir()) {
  /** @type {unknown} */
  let data;
  try {
    data = parseJSON(readFileSync(path.join(home, ".claude", "plugins", "installed_plugins.json"), "utf8")); // prettier-ignore
  } catch {
    return [];
  }
  const obj = /** @type {{ plugins?: Record<string, unknown> } | null} */ (data);
  const plugins = obj && typeof obj === "object" ? (obj.plugins ?? obj) : {};
  return Object.keys(plugins)
    .filter((k) => k.startsWith("xenomoon@"))
    .map((k) => ({
      ok: false,
      hard: false,
      label: `marketplace install of the xenomoon plugin found (${k}) — its hooks run beside this framework's; remove it with \`/plugin uninstall ${k}\``,
    }));
}

/** All hook rows for doctor. @param {string} frameworkDir @param {string} [home] @returns {Promise<Row[]>} */
export async function hookRows(frameworkDir, home) {
  const hooksDir = path.join(frameworkPluginDir(frameworkDir), "hooks");
  /** @type {string} */
  let hookRoot;
  try {
    const policy = path.join(hooksDir, "project-policy.mjs");
    ({ FRAMEWORK_DIR: hookRoot } = /** @type {{ FRAMEWORK_DIR: string }} */ (
      await importFile(policy)
    ));
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return [{ ok: false, hard: true, label: `hooks cannot resolve the framework root: hooks/project-policy.mjs fails to import: ${why}` }, ...marketplaceRows(home)]; // prettier-ignore
  }
  if (typeof hookRoot !== "string" || !path.isAbsolute(hookRoot))
    return [{ ok: false, hard: true, label: `hooks resolve the framework root to ${JSON.stringify(hookRoot)}, which is not an absolute path — the hooks cannot import framework modules through it; reinstall the plugin from this install` }, ...marketplaceRows(home)]; // prettier-ignore
  const root = rootRow(hookRoot, frameworkDir);
  const mods = await moduleRows(hookRoot, hookModules(readHooks(hooksDir)));
  return [root, ...mods, ...marketplaceRows(home)];
}

/** A path for the shell: quoted only when it holds whitespace. @param {string} p */
const shellPath = (p) => (/\s/.test(p) ? shq(p) : p);

/** The terminal route doctor prints on success (#146): Claude Code started with the framework
 * plugin and the project's domain plugin, with the session's settings (no Co-Authored-By line,
 * #161; session-settings.js). `domain` null: the project has no domain, so the
 * framework plugin alone, and the text says so.
 * @param {string} frameworkPluginDir
 * @param {{ name: string, domainPluginDir: string } | null} domain @returns {string[]} */
export function terminalRoute(frameworkPluginDir, domain) {
  const dirs = [frameworkPluginDir, ...(domain ? [domain.domainPluginDir] : [])];
  return [
    domain
      ? `  Terminal use: start Claude Code with the framework plugin and the ${domain.name} domain plugin —`
      : "  Terminal use: the domain is not set for this project, so only the framework plugin loads —",
    `    claude --settings ${shq(SESSION_SETTINGS_JSON)} ${dirs.map((d) => `--plugin-dir ${shellPath(d)}`).join(" ")}`,
    "  (The web UI loads the plugins automatically — no install needed.)",
  ];
}
