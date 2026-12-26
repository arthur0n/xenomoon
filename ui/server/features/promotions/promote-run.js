// The file-move half of promotion: resolve a project-local capability's source +
// plugin destination and move it. Pure (no argv, no process.exit), so both the
// CLI (`promote.js`) and the UI server (a one-click "Promote now" from the
// promotions board) share the exact same move semantics.
import { existsSync, readFileSync, renameSync, rmSync, mkdirSync, cpSync } from "node:fs";
import path from "node:path";
import { FRAMEWORK_PLUGIN_DIR } from "../../core/config.js";
import { scanPath, denylistFor, businessTermsFor } from "./contamination.js";
import { ensureDomainLibrary } from "./ensure-library.js";
import { isLockTimeout, withFileLock } from "../../../lib/file-lock.js";

export const PROMOTE_KINDS = new Set(["skills", "agents", "tools"]);

// One plain name: letters, digits, - _ . only, not starting with a dot, at most 120 characters
// (what promotions-store.js addPromotion keeps of a name).
const PLAIN_NAME_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$/;

/** Whether a capability name is one plain name, the only form that is joined into a location.
 * The one rule for the promote tool, promoteOne and doctor.
 * @param {string} name @returns {boolean} */
export function isPlainName(name) {
  return typeof name === "string" && PLAIN_NAME_RE.test(name);
}

/** Why such a name is refused, for the refusal messages. */
export const NOT_PLAIN_NAME =
  "not one plain name (letters, digits, - _ . only, not starting with a dot, at most 120 characters)";

// smoke_*.gd / play_*.gd auto-join the gate by filename glob (tools/lib/checks.sh
// run_gd_bots) — no explicit reference needed.
const AUTO_GLOB_RE = /^(smoke|play)_.*\.gd$/;

/** Whether a project-local tool is actually wired into the gate: it either matches the
 * smoke_ / play_ auto-glob prefix, or its name is referenced by the project's validate.sh /
 * validate.local.sh / checks.sh. Used to reject promoting an orphan tool nothing runs.
 * @param {string} name @param {string} projectDir @returns {boolean} */
export function isGateWired(name, projectDir) {
  if (AUTO_GLOB_RE.test(name)) return true;
  const wiringFiles = [
    path.join(projectDir, "tools", "validate.sh"),
    path.join(projectDir, "tools", "validate.local.sh"),
    path.join(projectDir, "tools", "lib", "checks.sh"),
  ];
  return wiringFiles.some((file) => {
    try {
      return readFileSync(file, "utf8").includes(name);
    } catch {
      return false;
    }
  });
}

/** Resolve the project-local source path and the plugin destination for this capability.
 * @param {string} kind @param {string} name @param {string} projectDir
 * @param {string} [pluginDir] destination plugin root override (temp fixtures in tests);
 *   defaults to the base plugin so existing project-path callers are byte-identical.
 * @returns {{ src: string, dst: string }} */
export function locate(kind, name, projectDir, pluginDir = FRAMEWORK_PLUGIN_DIR) {
  if (kind === "skills") {
    return {
      src: path.join(projectDir, ".claude", "skills", name),
      dst: path.join(pluginDir, "skills", name),
    };
  }
  if (kind === "agents") {
    const file = name.endsWith(".md") ? name : `${name}.md`;
    return {
      src: path.join(projectDir, ".claude", "agents", file),
      dst: path.join(pluginDir, "agents", file),
    };
  }
  return {
    src: path.join(projectDir, "tools", name),
    dst: path.join(pluginDir, "tools", name),
  };
}

/** Move src→dst, falling back to copy+remove across filesystems. @param {string} src @param {string} dst */
function movePath(src, dst) {
  try {
    renameSync(src, dst);
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e)?.code !== "EXDEV") throw e;
    cpSync(src, dst, { recursive: true });
    rmSync(src, { recursive: true, force: true });
  }
}

/** Promote one capability project→plugin. Never throws on a skip — returns the outcome so
 * the batch path can keep going. @param {string} kind @param {string} name @param {string} projectDir
 * @param {{ force?: boolean, pluginDir?: string }} [opts] force: promote despite a contamination
 * block (CLI --force). pluginDir: destination plugin root override (temp fixtures in tests);
 * defaults to the base plugin.
 * @returns {{ ok: boolean, msg: string }} */
export function promoteOne(kind, name, projectDir, opts = {}) {
  if (!PROMOTE_KINDS.has(kind)) return { ok: false, msg: `skip ${kind}/${name}: unknown kind` };
  if (!isPlainName(name))
    return { ok: false, msg: `skip ${kind}/${name}: ${NOT_PLAIN_NAME}; nothing was moved` };
  const pluginDir = opts.pluginDir ?? FRAMEWORK_PLUGIN_DIR;
  ensureDomainLibrary(pluginDir); // lazily heal the pack's learning scaffolds (idempotent)
  const { src, dst } = locate(kind, name, projectDir, pluginDir);
  // The "already there" check and the move run under one lock on the destination (#87), so two
  // servers promoting the same capability at once cannot both pass the check.
  try {
    return withFileLock(dst, () =>
      checkAndMove({ kind, name, projectDir, opts, src, dst, pluginDir }),
    );
  } catch (err) {
    if (isLockTimeout(err)) {
      return { ok: false, msg: `skip ${kind}/${name}: ${/** @type {Error} */ (err).message}` };
    }
    throw err;
  }
}

/** promoteOne's checks and move, without the lock.
 * @param {{ kind: string, name: string, projectDir: string, opts: { force?: boolean },
 *   src: string, dst: string, pluginDir: string }} a
 * @returns {{ ok: boolean, msg: string }} */
function checkAndMove({ kind, name, projectDir, opts, src, dst, pluginDir }) {
  // Check "already in the plugin" BEFORE "missing project-local source": a capability already shipped
  // in the plugin usually has NO project-local copy, so the src-missing check would otherwise fire a
  // confusing "not found at <project path>" instead of the clear "already in the plugin" skip.
  if (existsSync(dst))
    return {
      ok: false,
      msg:
        `skip ${kind}/${name}: it is already in the plugin (${dst}). ` +
        `promote only ADDS new capabilities — it never UPDATES core. To improve it, edit it ` +
        `in the plugin directly (it re-materializes to every install); keep project-specific bits ` +
        `in a project-local extension the core sources. See plugin/docs/process/promotion.md → "Updating an existing core file".`,
    };
  if (!existsSync(src)) return { ok: false, msg: `skip ${kind}/${name}: not found at ${src}` };
  // Contamination gate: plugin/ ships to EVERY install, so a promoted capability must be AGNOSTIC.
  // res:// project-specific refs are a hard functional break for TOOLS only (a hardcoded resource fails other
  // installs' gates); skills/agents cite res:// convention paths legitimately, so they are gated on the
  // universal signals (codenames, absolute/sibling-project paths, provenance) instead. --force overrides.
  if (!opts.force) {
    // Every kind gets the per-project privacy FLOOR: the bound project's proper nouns (denylist) and its verbatim
    // business-rule lines (businessTerms) — the scanner stays pure, the caller reads.
    const [hit] = scanPath(src, {
      checkRes: kind === "tools",
      denylist: denylistFor(projectDir),
      businessTerms: businessTermsFor(projectDir),
    });
    if (hit)
      return {
        ok: false,
        msg:
          `skip ${kind}/${name}: PROJECT-CONTAMINATION (${hit.signal}) — ` +
          `${path.relative(projectDir, hit.file)} contains "${hit.match}". ${hit.hint} ` +
          `plugin/ ships to every install, so it must be agnostic (the project's own facts live project-local). ` +
          `Fix it and re-promote, or pass --force to promote anyway. See plugin/docs/process/promotion.md.`,
      };
  }
  mkdirSync(path.dirname(dst), { recursive: true });
  movePath(src, dst);
  return { ok: true, msg: `moved ${kind}/${name} → ${path.basename(pluginDir)}` };
}
