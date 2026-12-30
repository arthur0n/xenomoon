// Every line of `npm run doctor` for one project (#343), built from facts handed in:
// doctor-checks.js passes the resolved config (ctx) and the real outside reads and writes (deps);
// a test passes its own. With `readOnly` no write function is called: a check that would write
// says "could not check" and why.
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { parseJSON } from "../../lib/json.js";
import { nodeRow, projectPresentRow } from "./doctor-row.js";
import { configError, isOtherCopy, issuekitRow, workspaceRepos } from "./doctor-issuekit.js";
import { testWorkersRows } from "./doctor-test-workers.js";
import {
  ghRow,
  graphifyRow,
  integrationRows,
  promotionsLine,
  registryRow,
  rtkRow,
  scaffoldRow,
} from "./doctor-tools.js";

/** @typedef {import("./doctor-row.js").Row} Row */
/** @typedef {import("./doctor-tools.js").RunResult} RunResult */

/**
 * @typedef {object} DoctorCtx
 * @property {string} projectDir @property {string} frameworkDir
 * @property {string} frameworkPluginDir @property {string} domainPluginDir
 * @property {{ name: string, label: string, populated: boolean, materializeIntoProject: boolean }} domain
 * @property {string} projectFile @property {string} resAssetMount @property {string} issuekit
 * @property {boolean} readOnly @property {string} nodeVersion
 */

/**
 * @typedef {object} DoctorDeps
 * @property {(projectDir: string) => void} prepare - writes: the project's generated files
 * @property {(pluginDir: string) => string[]} ensureLibrary - writes: the learning scaffolds
 * @property {(frameworkDir: string) => boolean} register - writes: the install list
 * @property {(opts: { repair: boolean }) => Record<string, string | null>} readRegistry
 * @property {(cmd: string, args: string[]) => RunResult} run - a read-only command
 * @property {(name: string) => string | null} resolveCommand - what PATH finds, real path
 * @property {import("./doctor-tools.js").Agent[]} agents
 * @property {(id: string, v: import("./doctor-tools.js").Verdict) => string[]} [warningsOf]
 * @property {(frameworkDir: string) => Promise<Row[]>} hookRows
 * @property {(frameworkDir: string) => string | null} hooksOff
 * @property {(projectDir: string) => import("./doctor-test-workers.js").Findings} testFindings
 * @property {() => { requested: number, approved: number, appliable: number }} promotions
 * @property {() => string[]} orphanLines
 * @property {(projectDir: string) => { user: string | null, issuesRepo?: string | null } | { error: string }} githubAccount
 *   issuesRepo: the project's separate issue tracker (`github.issuesRepo`), null when none
 * @property {(dir: string) => unknown} loadWorkspace
 */

/** Count files with a suffix in a dir (0 if missing). @param {string} dir @param {string} suffix */
function countFiles(dir, suffix) {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(suffix)).length;
  } catch {
    return 0;
  }
}

/** Count skill folders (a folder with a SKILL.md). @param {string} dir */
function countSkills(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter(
      (e) => e.isDirectory() && existsSync(path.join(dir, e.name, "SKILL.md")),
    ).length;
  } catch {
    return 0;
  }
}

/** The capabilities line: real counts of the framework plugin and the pack's, and a pack with
 * no plugin folder said so. @param {DoctorCtx} ctx @returns {Row} */
function capabilityRow(ctx) {
  const dirs = [ctx.frameworkPluginDir, ...(existsSync(ctx.domainPluginDir) ? [ctx.domainPluginDir] : [])]; // prettier-ignore
  const agents = dirs.map((d) => countFiles(path.join(d, "agents"), ".md")).reduce((a, b) => a + b, 0); // prettier-ignore
  const skills = dirs.map((d) => countSkills(path.join(d, "skills"))).reduce((a, b) => a + b, 0);
  const noPack = dirs.length === 1 ? `; the ${ctx.domain.name} pack has no plugin folder` : "";
  if (!ctx.domain.populated)
    return { ok: true, hard: false, label: `${ctx.domain.label} domain starts empty — learns the project (${agents} agents, ${skills} skills${noPack})` }; // prettier-ignore
  return { ok: agents + skills > 0, hard: true, label: `plugin capabilities (${agents} agents, ${skills} skills${noPack})` }; // prettier-ignore
}

/** @typedef {{ engines?: { node?: string }, workspaces?: string[] | { packages?: string[] } }} Pkg */

/** A package.json, or null when missing or unreadable. @param {string} dir @returns {Pkg | null} */
function readPkg(dir) {
  try {
    return /** @type {Pkg} */ (parseJSON(readFileSync(path.join(dir, "package.json"), "utf8")));
  } catch {
    return null;
  }
}

/** The engines.node range of a folder's package.json, null when none. @param {string} dir */
const enginesOf = (dir) => readPkg(dir)?.engines?.node ?? null;

/** The subfolders of `dir`, never node_modules. @param {string} dir @returns {string[]} */
function subdirs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name !== "node_modules")
      .map((e) => e.name);
  } catch {
    return [];
  }
}

/** How deep a `dir/**` workspaces entry is followed. */
const DEEP_LEVELS = 4;

/** Every folder under `rel`, up to `levels` deep (subdirs: a symlinked folder is no directory
 * entry, so none is followed). @param {string} dir @param {string} rel @param {number} levels
 * @returns {string[]} */
function foldersUnder(dir, rel, levels) {
  if (levels === 0) return [];
  return subdirs(path.join(dir, rel)).flatMap((n) => {
    const sub = path.join(rel, n);
    return [sub, ...foldersUnder(dir, sub, levels - 1)];
  });
}

/** Whether every part of `rel` under `dir` is a real folder inside the repo: no `..`, no
 * node_modules, no symlink (lstat), no read error. @param {string} dir @param {string} rel */
function ownFolder(dir, rel) {
  const parts = path
    .normalize(rel)
    .split(path.sep)
    .filter((x) => x && x !== ".");
  if (parts.some((x) => x === ".." || x === "node_modules")) return false;
  try {
    return parts.every((_, i) => lstatSync(path.join(dir, ...parts.slice(0, i + 1))).isDirectory()); // prettier-ignore
  } catch {
    return false;
  }
}

/** The folders one workspaces entry names: a folder, every folder under `dir/*`, or under
 * `dir/**` up to DEEP_LEVELS deep; another pattern names none, and so does one that starts
 * outside the repo's own folders. @param {string} dir @param {string} pattern @returns {string[]} */
function workspaceFolders(dir, pattern) {
  const p = pattern.replace(/^\.\//, "").replace(/\/+$/, "");
  const star = /^(.*)\/(\*{1,2})$/.exec(p);
  if (star) {
    const prefix = star[1] ?? "";
    return ownFolder(dir, prefix) ? foldersUnder(dir, prefix, star[2] === "**" ? DEEP_LEVELS : 1) : []; // prettier-ignore
  }
  return /[!*?{[]/.test(p) ? [] : [p];
}

/** The package folders of one repo whose engines range counts: the repo itself, the workspaces
 * its package.json lists, and each first-level subfolder with a package.json; never inside
 * node_modules. @param {string} dir @returns {string[]} relative; "" is the repo itself */
function packageDirs(dir) {
  const ws = readPkg(dir)?.workspaces;
  const patterns = Array.isArray(ws) ? ws : (ws?.packages ?? []);
  const found = new Set([...subdirs(dir), ...patterns.flatMap((p) => workspaceFolders(dir, p))]);
  const subs = [...found]
    .map((d) => path.normalize(d))
    .filter((d) => ownFolder(dir, d) && existsSync(path.join(dir, d, "package.json")));
  return ["", ...new Set(subs)];
}

/** The Node line: the framework's range and each package's of each repo, named by its folder.
 * @param {DoctorCtx} ctx
 * @param {{ repos: import("./doctor-issuekit.js").RepoFact[] } | { listError: string } | null} ws */
function nodeLine(ctx, ws) {
  const repoDirs = ws && "repos" in ws ? ws.repos.map((r) => ({ where: r.path, dir: path.join(ctx.projectDir, r.path) })) : [{ where: "", dir: ctx.projectDir }]; // prettier-ignore
  const ranges = [
    { where: "the framework", range: enginesOf(ctx.frameworkDir) },
    ...repoDirs.flatMap(
      (r) =>
      packageDirs(r.dir).map((sub) => ({ where: [r.where, sub].filter(Boolean).join("/") || "the project", range: enginesOf(path.join(r.dir, sub)) })), // prettier-ignore
    ),
  ];
  return nodeRow(ctx.nodeVersion, ranges);
}

/** Nearest `<name>` walking up from `dir`. @param {string} dir @param {string} name */
function findUp(dir, name) {
  for (let cur = dir; ; cur = path.dirname(cur)) {
    if (existsSync(path.join(cur, name))) return path.join(cur, name);
    if (path.dirname(cur) === cur) return null;
  }
}

/** @param {string} p */
function real(p) {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

/** The issuekit line. @param {DoctorCtx} ctx @param {DoctorDeps} deps
 * @param {ReturnType<typeof workspaceRepos>} ws */
function issuekitLine(ctx, deps, ws) {
  const shipped = existsSync(ctx.issuekit);
  const resolved = deps.resolveCommand("issuekit");
  const own = [ctx.issuekit, path.join(ctx.frameworkPluginDir, "bin", "issuekit")].map(real).filter((p) => p !== null); // prettier-ignore
  const config = findUp(ctx.projectDir, ".issuekit.json");
  const account = deps.githubAccount(ctx.projectDir);
  return issuekitRow({
    issuesRepo: "issuesRepo" in account ? (account.issuesRepo ?? null) : null,
    issuekit: ctx.issuekit,
    shipped,
    resolved,
    stale: shipped && isOtherCopy(resolved, own),
    config,
    configError: config ? configError(config) : null,
    projectDir: ctx.projectDir,
    workspaceTop: ws !== null && "repos" in ws,
    ...(ws && "repos" in ws ? { repos: ws.repos } : {}),
    ...(ws && "listError" in ws ? { listError: ws.listError } : {}),
  });
}

/** Whether a command is on PATH (its --version answers). @param {DoctorDeps} deps @param {string} cmd */
const answers = (deps, cmd) => deps.run(cmd, ["--version"]).status === 0;

/** The project lines, in the order they print. @param {DoctorCtx} ctx @param {DoctorDeps} deps
 * @returns {Promise<Row[]>} */
async function projectRows(ctx, deps) {
  const ws = workspaceRepos(ctx.projectDir);
  /** @type {Row[]} */
  const rows = [
    { ok: existsSync(path.join(ctx.frameworkPluginDir, ".claude-plugin", "plugin.json")), hard: true, label: "xenomoon plugin manifest present" }, // prettier-ignore
    scaffoldRow({ readOnly: ctx.readOnly, ensure: () => deps.ensureLibrary(ctx.frameworkPluginDir), missing: () => missingScaffolds(ctx.frameworkPluginDir) }), // prettier-ignore
    capabilityRow(ctx),
    projectPresentRow(ctx.projectDir, ctx.projectFile, deps.loadWorkspace),
  ];
  if (ctx.domain.materializeIntoProject)
    rows.push(
      { ok: existsSync(path.join(ctx.projectDir, "tools", "validate.sh")), hard: true, label: "tools/ materialized into the project (gitignored)" }, // prettier-ignore
      { ok: existsSync(path.join(ctx.projectDir, ".xenomoon", "manifest.json")), hard: false, label: "facts manifest generated (.xenomoon/manifest.json)" }, // prettier-ignore
      { ok: isLink(path.join(ctx.projectDir, ctx.resAssetMount)), hard: false, label: `${ctx.resAssetMount}/ symlinked to the external asset library` }, // prettier-ignore
    );
  rows.push(rtkRow(answers(deps, "rtk")), namingRow(ctx), issuekitLine(ctx, deps, ws));
  rows.push(graphifyRow(answers(deps, "graphify")), nodeLine(ctx, ws));
  rows.push(ghRow(deps.run("gh", ["auth", "status", "--json", "hosts"]), deps.githubAccount(ctx.projectDir))); // prettier-ignore
  return rows;
}

/** @param {string} p */
function isLink(p) {
  try {
    return readdirSync(path.dirname(p), { withFileTypes: true }).some((e) => e.name === path.basename(p) && e.isSymbolicLink()); // prettier-ignore
  } catch {
    return false;
  }
}

/** The scaffold files ensureDomainLibrary creates that are missing. @param {string} pluginDir */
export function missingScaffolds(pluginDir) {
  const files = [
    path.join(pluginDir, "skills", "README.md"),
    path.join(pluginDir, "library", "README.md"),
    ...["findings", "verdicts", "tools"].map((k) => path.join(pluginDir, "library", k, "index.md")),
  ];
  return files.filter((f) => !existsSync(f));
}

/** Project-local agents that break the naming convention. @param {DoctorCtx} ctx @returns {Row} */
function namingRow(ctx) {
  /** @type {string[]} */
  const issues = [];
  /** @type {string[]} */
  let names;
  try {
    names = readdirSync(path.join(ctx.projectDir, ".claude", "agents")).filter((f) => f.endsWith(".md")); // prettier-ignore
  } catch {
    names = [];
  }
  const framework = new Set(
    (existsSync(path.join(ctx.frameworkPluginDir, "agents")) ? readdirSync(path.join(ctx.frameworkPluginDir, "agents")) : []) // prettier-ignore
      .filter((f) => f.endsWith(".md"))
      .map((f) => f.replace(/\.md$/, "")),
  );
  for (const f of names) {
    const name = f.replace(/\.md$/, "");
    if (framework.has(name)) issues.push(`${name} shadows a framework agent`);
    else if (!name.startsWith("p-")) issues.push(`${name} missing the p- prefix`);
  }
  return issues.length
    ? { ok: false, hard: false, label: `project agent naming: ${issues.join("; ")} (convention: docs/ROSTER.md)` } // prettier-ignore
    : { ok: true, hard: false, label: "project agents follow the p- naming convention" };
}

/** Every line, the lines printed after them, and nothing written when `ctx.readOnly`.
 * @param {DoctorCtx} ctx @param {DoctorDeps} deps
 * @returns {Promise<{ rows: Row[], after: string[] }>} */
export async function runDoctor(ctx, deps) {
  if (!ctx.readOnly) deps.prepare(ctx.projectDir);
  const rows = await projectRows(ctx, deps);
  rows.push(...(await integrationRows(deps.agents, { readOnly: ctx.readOnly, warningsOf: deps.warningsOf }))); // prettier-ignore
  rows.push(...(await deps.hookRows(ctx.frameworkDir)));
  const off = deps.hooksOff(ctx.frameworkDir);
  if (off) rows.push({ ok: false, hard: false, label: off });
  rows.push(...testWorkersRows(deps.testFindings(ctx.projectDir)));
  rows.push(
    registryRow({
      readOnly: ctx.readOnly,
      register: () => deps.register(ctx.frameworkDir),
      count: () => Object.keys(deps.readRegistry({ repair: !ctx.readOnly })).length,
    }),
  );
  const p = deps.promotions();
  const line = promotionsLine({ requested: p.requested, appliable: p.appliable, dead: p.approved - p.appliable, projectDir: ctx.projectDir }); // prettier-ignore
  return { rows, after: [...(line ? [line] : []), ...deps.orphanLines()] };
}
