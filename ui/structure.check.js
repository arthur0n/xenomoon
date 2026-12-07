// Structure guard (bare node; in `npm run validate`, pre-commit and CI): ui/server/ holds only domain
// folders; ui/app/ holds only APP_TOP and its code lives in ui/app/src/ (pages, features, components,
// core; .jsx/.js only); no .jsx elsewhere under ui/, no symlink; the old hand-written page (ui/client/,
// ui/index.html) never comes back, e.g. through an upstream sync. Each message says where a file goes.
//   node ui/structure.check.js        # exits 1 (and lists offenders) on any violation
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const UI = path.dirname(fileURLToPath(import.meta.url)); // ui/
// Trees that must stay free of loose top-level code files.
const GUARDED = ["server"];
// The old hand-written page, replaced by the React page in ui/app/ (#127); it must not come back.
const GONE = ["client", "index.html"];
// Code files only — a top-level README.md or similar doc is fine; a stray module is not.
const CODE = /\.(js|mjs|cjs|jsx|ts|tsx)$/;
// ui/app/ top level: the Vite entry pages + config, the source folder, the git-ignored build.
// project.html is allowed before it exists. The hub build's `.build*` lock/temp folders are NOT
// listed: a leftover one is reported, as before.
// Each name maps to what it must be: a regular file or a real folder (never a symlink).
/** @type {Record<string, "file" | "folder">} */
const APP_TOP_KIND = {
  "index.html": "file",
  "project.html": "file",
  "vite.config.js": "file",
  src: "folder",
  dist: "folder",
};
const APP_TOP = Object.keys(APP_TOP_KIND);
// ui/app/src/ top level: these folders only (allowed, not required).
const APP_SRC = ["pages", "features", "components", "core"];
// Code below APP_SRC: JSX/JS with JSDoc types only — no .ts/.tsx/.mjs/.cjs.
const APP_CODE = /\.(js|jsx)$/;
const WHERE =
  "page code goes in ui/app/src/pages/<page>/, shared pieces in components/, one area per folder in features/, store/connection/tokens in core/";

const violations = [];
// Compared case-blind on ui/'s own entries, so ui/Client/ or ui/INDEX.html on a case-sensitive disk is caught.
const back = readdirSync(UI).filter((name) => GONE.includes(name.toLowerCase()));
for (const tree of GUARDED) {
  for (const e of readdirSync(path.join(UI, tree), { withFileTypes: true })) {
    if (e.isFile() && CODE.test(e.name)) violations.push(`ui/${tree}/${e.name}`);
  }
}

/**
 * Why an entry is not the kind it must be (Dirent types come from lstat: a symlink is never
 * reported as a file or folder), or null when it is.
 * @param {import("node:fs").Dirent} e
 * @param {"file" | "folder"} want
 * @param {string} rel path shown in the message, e.g. ui/app/src
 * @returns {string | null}
 */
function kindViolation(e, want, rel) {
  if (e.isSymbolicLink()) {
    return `${rel} — must be a real ${want}, not a symlink: replace the link with the ${want} itself`;
  }
  const ok = want === "file" ? e.isFile() : e.isDirectory();
  return ok
    ? null
    : `${rel} — must be a ${want === "file" ? "regular file" : "folder"}: remove it and create it as a ${want}`;
}

/**
 * Every ui/app/ layout violation, each with where the entry belongs.
 * @param {string} app absolute path of ui/app/
 * @returns {string[]}
 */
function appViolations(app) {
  const out = [];
  let srcOk = false;
  for (const e of readdirSync(app, { withFileTypes: true })) {
    const want = APP_TOP_KIND[e.name];
    if (!want) {
      out.push(`ui/app/${e.name} — ui/app/ holds only ${APP_TOP.join(", ")}; ${WHERE}`);
      continue;
    }
    const bad = kindViolation(e, want, `ui/app/${e.name}`);
    if (bad) out.push(bad);
    else if (e.name === "src") srcOk = true;
  }
  if (!srcOk) return out;
  const src = path.join(app, "src");
  for (const e of readdirSync(src, { withFileTypes: true })) {
    const bad = APP_SRC.includes(e.name) && kindViolation(e, "folder", `ui/app/src/${e.name}`);
    if (bad) out.push(bad);
    else if (!e.isDirectory())
      out.push(`ui/app/src/${e.name} — no loose file at the top of src/; ${WHERE}`);
    else if (!APP_SRC.includes(e.name)) {
      out.push(
        `ui/app/src/${e.name}/ — unknown folder; src/ holds only ${APP_SRC.join(", ")}: ${WHERE}`,
      );
    } else {
      let tree = /** @type {string[]} */ ([]);
      try {
        tree = readdirSync(path.join(src, e.name), { recursive: true, encoding: "utf8" });
      } catch {
        // An unreadable folder below: strayJsx reports it ("cannot read …").
      }
      for (const rel of tree) {
        if (CODE.test(rel) && !APP_CODE.test(rel)) {
          out.push(
            `ui/app/src/${e.name}/${rel} — rename to .jsx (or .js) with JSDoc types, no .ts/.tsx/.mjs/.cjs`,
          );
        }
      }
    }
  }
  return out;
}

/**
 * A folder's entries, or null after pushing what to do when it cannot be read (EACCES, …).
 * @param {string} dir absolute path
 * @param {string} rel the same path shown from the repo root
 * @param {string[]} out
 * @returns {import("node:fs").Dirent[] | null}
 */
function readOrReport(dir, rel, out) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    const code = /** @type {NodeJS.ErrnoException} */ (err).code ?? String(err);
    out.push(`cannot read ${rel}: ${code}; fix its permissions or remove it`);
    return null;
  }
}

/**
 * Every .jsx file under ui/ outside ui/app/src/ (`.jsx` lives only in the app's source), every
 * symlink anywhere under ui/ (ui/app/src/ included), and every folder that cannot be read. Walks
 * by hand so node_modules, ui/app/dist and ui/app/.build* are pruned and symlinks are not followed
 * (Node 24's recursive readdirSync follows symlinked folders and cannot prune). Links at the top
 * of ui/app/ and ui/app/src/ are left to appViolations, which already reports them.
 * @param {string} dir absolute path
 * @param {string} rel the same path shown from the repo root, e.g. ui/lib
 * @param {string[]} out
 * @returns {string[]}
 */
function strayJsx(dir, rel, out = []) {
  const entries = readOrReport(dir, rel, out);
  if (!entries) return out;
  const inSrc = rel === "ui/app/src" || rel.startsWith("ui/app/src/");
  for (const e of entries) {
    const r = `${rel}/${e.name}`;
    const skip =
      e.name === "node_modules" ||
      r === "ui/app/dist" ||
      (rel === "ui/app" && e.name.startsWith(".build"));
    if (skip) continue;
    if (e.isSymbolicLink()) {
      if (rel !== "ui/app" && rel !== "ui/app/src") {
        out.push(`${r} — ui/ holds no symlinks: replace the link with the real file or folder`);
      }
    } else if (e.isDirectory()) {
      strayJsx(path.join(dir, e.name), r, out);
    } else if (!inSrc && e.name.endsWith(".jsx")) {
      out.push(
        `${r} — .jsx lives only in ui/app/src/: move it to ui/app/src/<pages|features|components|core>/…, or make it a .js file`,
      );
    }
  }
  return out;
}

const appBad = appViolations(path.join(UI, "app"));
if (appBad.length) {
  console.error("✗ structure: entry(ies) out of place in the app folder (ui/app/):");
  for (const v of appBad) console.error(`    ${v}`);
}
const jsxBad = strayJsx(UI, "ui");
if (jsxBad.length) {
  console.error(
    "✗ structure: .jsx outside ui/app/src/, symlink(s) or unreadable folder(s) under ui/:",
  );
  for (const v of jsxBad) console.error(`    ${v}`);
}
if (back.length) {
  console.error("✗ structure: the old hand-written page is back under ui/:");
  for (const name of back) console.error(`    ui/${name}`);
  console.error(
    "  The project page is the React page in ui/app/ (#127): delete it; port what it adds to ui/app/src/.",
  );
}
if (violations.length) {
  console.error("✗ structure: loose top-level module(s) break the by-domain layout:");
  for (const v of violations) console.error(`    ${v}`);
  console.error("  Move each into a domain folder — core/ (+core/http/), integrations/<name>/,");
  console.error("  features/<domain>/, mcp-tools/, cli/. See .claude/CLAUDE.md → Layout.");
}
if (back.length || violations.length || appBad.length || jsxBad.length) process.exit(1);
console.log(
  "ok  ui/server holds only domain folders (no stray top-level modules); no ui/client or ui/index.html; ui/app holds only its pages, src/ only pages, features, components, core (.jsx/.js code); no .jsx elsewhere under ui/.",
);
