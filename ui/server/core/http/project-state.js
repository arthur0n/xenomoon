// Live project inventory — scanned on every /api/state request so it never
// drifts from what's actually on disk.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { parseJSON } from "../../../lib/json.js";
import {
  PROJECT_DIR,
  PROJECT_FOUND,
  ENGINE,
  DOMAIN,
  FRAMEWORK_DIR,
  FRAMEWORK_PLUGIN_DIR,
  DOMAIN_PLUGIN_DIR,
  hermesPublicConfig,
  codexPublicConfig,
  getOnboarded,
} from "../config.js";
import { parseFrontmatter } from "../../../lib/frontmatter.js";
import { readProfiles } from "../../cli/profiles.js";
import { entryForDir } from "../../cli/project-entry.js";
import { needsSetup } from "../first-boot.js";

/**
 * @param {string} dir
 * @param {string[]} exts
 * @param {string[]} [out]
 * @param {string} [base]
 * @param {Set<string>} [ignore] directory names to skip (e.g. node_modules, dist); dot-dirs are always skipped
 * @returns {string[]}
 */
function walk(dir, exts, out = [], base = dir, ignore) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory() && ignore?.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, exts, out, base, ignore);
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(path.relative(base, full));
  }
  return out;
}

/** @param {string} file @returns {string} */
function firstHeading(file) {
  try {
    const line = readFileSync(file, "utf8")
      .split("\n")
      .find((l) => l.startsWith("# "));
    return line ? line.slice(2).trim() : path.basename(file);
  } catch {
    return path.basename(file);
  }
}

/** Collect agents (name + model) across dirs; earlier dirs win on name clash (plugin first,
 * then the project's own unpromoted agents). @param {string[]} dirs */
function collectAgents(dirs) {
  /** @type {Map<string, { name: string, model: string | null }>} */
  const seen = new Map();
  for (const d of dirs) {
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d)) {
      if (!f.endsWith(".md")) continue;
      const name = f.replace(/\.md$/, "");
      if (seen.has(name)) continue;
      let model = null;
      try {
        model = readFileSync(path.join(d, f), "utf8").match(/^model:\s*(\S+)/m)?.[1] ?? null;
      } catch {
        /* unreadable — leave model null */
      }
      seen.set(name, { name, model });
    }
  }
  return [...seen.values()];
}

/** Collect skill folder names across dirs (deduped, plugin first). @param {string[]} dirs */
function collectSkills(dirs) {
  /** @type {Set<string>} */
  const seen = new Set();
  for (const d of dirs) {
    if (!existsSync(d)) continue;
    for (const e of readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) seen.add(e.name);
  }
  return [...seen];
}

/** The project's display name: the engine project file's name (package.json `name`, or the INI
 * `config/name="…"`), else the directory basename. Shared by /api/state and /api/status.
 * @param {string} [dir] @returns {string} */
export function projectName(dir = PROJECT_DIR) {
  let name = path.basename(dir);
  try {
    const raw = readFileSync(path.join(dir, ENGINE.projectFile), "utf8");
    // package.json (Node/webapp) → "name"; the reference engine's INI project file → config/name="…".
    if (ENGINE.projectFile.endsWith(".json")) {
      const pkg = /** @type {{ name?: unknown }} */ (parseJSON(raw));
      if (typeof pkg.name === "string" && pkg.name) name = pkg.name;
    } else {
      const m = raw.match(/config\/name="([^"]+)"/)?.[1];
      if (m) name = m;
    }
  } catch {}
  return name;
}

/** The name the hub knows the project at `dir` by: its key in the install's `projects` map, so
 * the status and the hub row carry one name. A project the map does not list (a server started by
 * path) keeps its display name.
 * @param {import("../../cli/profiles.js").ProfilesParse} profiles @param {string} dir
 * @param {string} installDir @param {string} displayName @returns {string} */
export function statusName(profiles, dir, installDir, displayName) {
  const listed = profiles.ok ? entryForDir(profiles.projects, dir, installDir) : null;
  return listed?.name ?? displayName;
}

/** The one name of the project at `dir`, read from disk: the hub's name for it (statusName over
 * the install's map), else projectName. Both /api/state and /api/status use it.
 * @param {string} [dir] @param {string} [installDir] @returns {string} */
export function hubName(dir = PROJECT_DIR, installDir = FRAMEWORK_DIR) {
  return statusName(readProfiles(installDir), dir, installDir, projectName(dir));
}

/** The route calls it with no arguments; a test passes its own folders.
 * @param {string} [dir] @param {string} [installDir]
 * @returns {import("../../../lib/types.js").ProjectState} */
export function projectState(dir = PROJECT_DIR, installDir = FRAMEWORK_DIR) {
  const name = hubName(dir, installDir);
  // Directory names to skip while scanning the project tree (node_modules, dist, …) — keeps a real
  // Node/webapp repo's inventory from drowning in dependency files. A domain may declare none for a
  // whole-tree scan.
  const ignore = new Set(DOMAIN.inventory.ignore);
  return {
    name,
    dir,
    // The install (framework) folder: the page cuts it from a shown path, as it does `dir`.
    installDir,
    // false → PROJECT_DIR has no engine project file (the domain's marker); the UI shows a setup
    // banner instead of empty panels (see loadState in project-tree.js).
    found: PROJECT_FOUND,
    onboarded: getOnboarded(),
    // The page offers the setup button while this is true (first-boot.js needsSetup, the one rule).
    needsSetup: needsSetup({ projectDir: dir }),
    designDocs: walk(path.join(dir, "design"), [".md"], [], dir)
      .filter((f) => !f.endsWith("README.md"))
      .map((f) => ({ path: f, title: firstHeading(path.join(dir, f)) })),
    // Research record catalog (addon/tool/skill researchers) — records carry OKF-style
    // YAML frontmatter (type/title/description, gated by `npm run check:library`), so the
    // sidebar shows the verdict without opening docs. index.md files are generated
    // navigation, not records.
    library: walk(path.join(dir, "library"), [".md"], [], dir)
      .filter((f) => !f.endsWith("README.md") && !f.endsWith("index.md"))
      .map((f) => {
        const full = path.join(dir, f);
        /** @type {import("../../../lib/frontmatter.js").FrontmatterData | null} */
        let fm = null;
        try {
          fm = parseFrontmatter(readFileSync(full, "utf8")).data;
        } catch {}
        return {
          path: f,
          title: typeof fm?.title === "string" && fm.title ? fm.title : firstHeading(full),
          type: typeof fm?.type === "string" && fm.type ? fm.type : null,
          description:
            typeof fm?.description === "string" && fm.description ? fm.description : null,
        };
      }),
    scenes: walk(dir, DOMAIN.inventory.scenes, [], dir, ignore),
    scripts: walk(dir, DOMAIN.inventory.scripts, [], dir, ignore),
    // Capabilities come from the xenomoon plugin (the framework source) and the project's domain
    // plugin (domains/<name>/plugin/; a missing folder yields nothing); a project may also carry
    // its own unpromoted agents/skills in .claude/. Show all, framework first.
    agents: [
      ...collectAgents([
        path.join(FRAMEWORK_PLUGIN_DIR, "agents"),
        path.join(DOMAIN_PLUGIN_DIR, "agents"),
        path.join(dir, ".claude", "agents"),
      ]),
      // Hermes and Codex are external workers behind mcp tools, not SDK agent .md files — so
      // the file scan above never finds them. Surface each in the roster whenever it is
      // enabled, same as any team member; the client's DISPLAY map labels the ids ("hermes" →
      // "Hermes: Researcher", "codex" → "Codex: Reviewer") and colors them. Codex's model
      // column says `openai/codex` — the codex CLI owns the actual model choice and the
      // framework never sees it, so naming the vendor+CLI is honest where the retired
      // codex-review.md agent's "Codex · sonnet" was not. Kimi stays unlisted until it earns
      // a row the same way.
      ...(hermesPublicConfig().enabled
        ? [{ name: "hermes", model: hermesPublicConfig().model }]
        : []),
      ...(codexPublicConfig().enabled ? [{ name: "codex", model: "openai/codex" }] : []),
    ],
    skills: collectSkills([
      path.join(FRAMEWORK_PLUGIN_DIR, "skills"),
      path.join(DOMAIN_PLUGIN_DIR, "skills"),
      path.join(dir, ".claude", "skills"),
    ]),
    // External Hermes researcher config for the settings panel — key-free (hasKey only).
    hermes: hermesPublicConfig(),
    // Optional Codex reviewer config for the settings panel — secret-free (enabled + vendored).
    codex: codexPublicConfig(),
  };
}
