/** Whether a call changes framework code from a project session (#299): the ONE check the
 * consequential-gate hook, the owner pass and framework-fix read, so all refuse the same things
 * with the same words. A project reports a framework bug; it never changes the framework.
 *
 * The session's project is the folder the session STARTED in (`XENOMOON_PROJECT_DIR`, set by the
 * project server, else `CLAUDE_PROJECT_DIR`), through `resolveProjectDir`: never the folder it is
 * in now. No project: not a project session, nothing is refused here.
 * Framework code is every copy of the framework on this machine (the install, any clone of it, their
 * worktrees: a folder that holds FRAMEWORK_MARKERS) and the framework repo on GitHub.
 * The markers only PROTECT a folder; they never give a right. A session changes files of its own
 * project folder and its worktrees, never the running install. The right to write the framework
 * repo on GitHub belongs only to the framework project: a project the install's own
 * `.xenomoon.json` registers with the domain `framework` (`registeredFrameworkProject`). A project
 * cannot write that file: it is inside the install. */
import { existsSync } from "node:fs";
import path from "node:path";
import { checkoutOf, frameworkRepo, runGit } from "./framework-remote.js";
import { readInstallConfigStrict } from "./install-config.js";
import { EDIT_TOOLS, realPathOr } from "./project-paths.js";
import { resolveProjectDir } from "./project-settings.js";
import { commandWrites } from "./framework-code.shell.js";

/** The refusal of a change to framework code. */
export const FRAMEWORK_CODE_DENY = [
  "This changes framework code, and a project never changes the framework.",
  "Report the bug instead: file an issue with the File card (mcp__ui__pass with no command).",
  "Then move the blocked project issue to Waiting for the owner, naming the framework issue.",
].join("\n");

/** The refusal when the check cannot read the call (fail closed). */
export const FRAMEWORK_CODE_UNREAD = [
  "The framework-code check could not read this command, so it is refused.",
  "Write it more simply. To report a framework bug, file an issue with the File card.",
].join("\n");

/** Files only a copy of the framework holds, relative to its root (none under the plugin folder:
 * plugin paths are built only in ui/server/core/plugin-dirs.js). */
export const FRAMEWORK_MARKERS = [
  path.join("ui", "orchestrator-spine.md"),
  path.join("ui", "server", "cli", "install-main-guard.js"),
];

/** The session's project and the framework the check guards. `framework`: the project is the
 * framework project registered by the install (`registeredFrameworkProject`).
 * @typedef {{ projectDir: string, frameworkDir: string, framework: boolean }} CodeContext */

/** @param {string} p */
const real = (p) => realPathOr(p, path.resolve);
/** @param {string} p @param {string} root */
const inside = (p, root) => !!root && (p === root || p.startsWith(root + path.sep));
/** @param {string} dir */
const isCopy = (dir) => FRAMEWORK_MARKERS.every((m) => existsSync(path.join(dir, m)));

/** The real path of `p`, or of its nearest folder that exists (a file not written yet).
 * @param {string} p @returns {string} */
function existingReal(p) {
  let d = path.resolve(p);
  while (!existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  return real(d);
}

/** The folder a session started in: `XENOMOON_PROJECT_DIR`, else `CLAUDE_PROJECT_DIR`, else "".
 * @param {Record<string, string | undefined>} env */
export const sessionStartDir = (env) =>
  [env.XENOMOON_PROJECT_DIR, env.CLAUDE_PROJECT_DIR].find((v) => typeof v === "string" && v) ?? "";

/** The session's project (`resolveProjectDir` of the start folder), or "" for none.
 * @param {Record<string, string | undefined>} env @param {string} [home] */
export function sessionProject(env, home) {
  const start = sessionStartDir(env);
  return start ? resolveProjectDir(start, home) : "";
}

/** The context for a project, or null when there is none (nothing is refused then).
 * @param {string} projectDir @param {string} frameworkDir the running install
 * @returns {CodeContext | null} */
export function codeContext(projectDir, frameworkDir) {
  if (!projectDir) return null;
  const pr = real(projectDir);
  const fw = real(frameworkDir);
  return { projectDir: pr, frameworkDir: fw, framework: registeredFrameworkProject(fw, pr) };
}

/** Does the install's own `.xenomoon.json` register `projectDir` (a real path) as a project of the
 * domain `framework`? An entry's `dir` is read against the install folder. A config that cannot
 * be read gives no right. Its content is never printed.
 * @param {string} frameworkDir @param {string} projectDir @returns {boolean} */
export function registeredFrameworkProject(frameworkDir, projectDir) {
  const read = readInstallConfigStrict(frameworkDir);
  const projects = "config" in read ? read.config.projects : null;
  if (typeof projects !== "object" || projects === null) return false;
  const entries = /** @type {unknown[]} */ (Object.values(projects));
  return entries.some((p) => {
    const e = /** @type {{ dir?: unknown, domain?: unknown } | null} */ (p);
    if (e?.domain !== "framework" || typeof e.dir !== "string" || !e.dir) return false;
    return real(path.resolve(frameworkDir, e.dir)) === projectDir;
  });
}

/** The root of the framework copy `p` is in: the install when `p` is inside it, else the nearest
 * folder at or above `p` that holds FRAMEWORK_MARKERS; "" when none.
 * @param {string} p an absolute path @param {string} frameworkDir @returns {string} */
export function frameworkCopyRoot(p, frameworkDir) {
  const at = existingReal(p);
  const fw = real(frameworkDir);
  if (inside(at, fw)) return fw;
  for (let d = at; ; d = path.dirname(d)) {
    if (isCopy(d)) return d;
    if (path.dirname(d) === d) return "";
  }
}

/** Is a change at `target` a change to framework code this session may not make? Every copy but
 * the session's own project folder and its worktrees, and always the install.
 * @param {CodeContext} ctx @param {string} target an absolute path */
export function copyRefused(ctx, target) {
  const root = frameworkCopyRoot(target, ctx.frameworkDir);
  if (!root) return false;
  const at = existingReal(target);
  if (inside(at, ctx.frameworkDir)) return true;
  if (root === ctx.projectDir) return false;
  // A project inside an enclosing copy owns its own folder in it, nothing more.
  if (inside(ctx.projectDir, root)) return !inside(at, ctx.projectDir);
  return !(isCheckoutTop(ctx.projectDir) && checkoutOf(ctx.projectDir)(root));
}

/** Is `dir` the top folder of its own git checkout? A folder that only sits inside a repo of a
 * folder above it owns no checkout and no work folders. @param {string} dir */
function isCheckoutTop(dir) {
  const r = runGit(dir, ["rev-parse", "--show-toplevel"]);
  return r.status === 0 && real(r.stdout.trim()) === dir;
}

/** The refusal for an edit of `filePath` (relative to `cwd`), or null.
 * @param {CodeContext | null} ctx @param {unknown} filePath @param {string} cwd */
export function editRefusal(ctx, filePath, cwd) {
  if (!ctx || typeof filePath !== "string" || !filePath) return null;
  return copyRefused(ctx, path.resolve(cwd || ctx.projectDir, filePath)) ? FRAMEWORK_CODE_DENY : null; // prettier-ignore
}

/** The refusal for shell `command` run in `cwd`, or null: a write in a framework copy, any
 * `issuekit framework-fix`, and (not for the framework project) a GitHub write to the framework
 * repo or to a repo the command does not name readably. Issues and labels pass.
 * @param {CodeContext | null} ctx @param {string} command @param {string} cwd
 * @param {{ readRepo?: (dir: string) => string | null }} [deps] @returns {string | null} */
export function commandRefusal(ctx, command, cwd, { readRepo = frameworkRepo } = {}) {
  if (!ctx) return null;
  let w;
  try {
    w = commandWrites(command, path.resolve(cwd || ctx.projectDir));
  } catch {
    return FRAMEWORK_CODE_UNREAD;
  }
  if (w.frameworkFix || [...w.paths, ...w.ghHere].some((p) => copyRefused(ctx, p)))
    return FRAMEWORK_CODE_DENY;
  if (ctx.framework || !w.repos.length) return null;
  const fw = readRepo(ctx.frameworkDir)?.toLowerCase();
  const hit = (/** @type {string | null} */ r) => !fw || r === null || r.toLowerCase() === fw;
  return w.repos.some(hit) ? FRAMEWORK_CODE_DENY : null;
}

/** The hook's answer for one PreToolUse call: the refusal, or null. Only Bash and the edit tools
 * are judged; a read passes. @param {{ toolName: string, toolInput: unknown, cwd: string,
 * env: Record<string, string | undefined>, frameworkDir: string }} call @returns {string | null} */
export function hookRefusal({ toolName, toolInput, cwd, env, frameworkDir }) {
  const input = /** @type {{ command?: unknown, file_path?: unknown, notebook_path?: unknown }} */ (toolInput ?? {}); // prettier-ignore
  const bash = toolName === "Bash" && typeof input.command === "string" && !!input.command;
  if (!bash && !EDIT_TOOLS.has(toolName)) return null;
  const ctx = codeContext(sessionProject(env), frameworkDir);
  if (bash) return commandRefusal(ctx, String(input.command), cwd);
  return editRefusal(ctx, input.file_path ?? input.notebook_path, cwd);
}
