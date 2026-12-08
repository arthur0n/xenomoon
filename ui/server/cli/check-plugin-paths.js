// check:plugin-paths — the framework's and a pack's plugin folder come from ONE place,
// ui/server/core/plugin-dirs.js, re-exported by project-domain.js (`frameworkPluginDir(frameworkDir)`, `domainPluginDirOf(frameworkDir, name)`).
// A best-effort text check, not a parser. It scans the non-test JS under ui/server and ui/lib (every
// file but test code — *.test.js, *-test-support.js, *.fixture.js — and plugin-dirs.js itself) and refuses a string literal handed to a path or fs
// call (PATH_CALLS: `join`, `resolve`, `existsSync`, `readdirSync`, …, whatever the receiver) when the
// literal is exactly `plugin` or holds a `plugin` path segment (`plugin/x`, `x/plugin`, `x/plugin/y`;
// a template counts by its static text, each `${}` read as `*`). So `path.join(x, "plugin")`,
// `join(fw, "domains", name, "plugin", "skills")` and `existsSync(`${fw}/plugin/agents`)` are refused,
// while `descriptor.plugin`, `errs.push("plugin")`, a message or a comment naming plugin/ pass.
// Not seen: a literal outside such a call (a `"plugin"` entry of a list of relative scan roots, a
// `"plugin/…"` constant joined later, a git pathspec), a path built by `+` outside a call, a call
// through another name (`const j = path.join`), a literal inside a `${}`, regex literals holding a
// quote (they can throw the literal reader off), and `plugin` folders under another root (a project's).
//   node ui/server/cli/check-plugin-paths.js     # exit 1 on any hit
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** @typedef {{ line: number, text: string, fix: string }} PluginPathHit */
/** @typedef {{ start: number, end: number, text: string }} Literal */

const HELPERS = "ui/server/core/plugin-dirs.js";
const FRAMEWORK_FIX = `frameworkPluginDir(frameworkDir) from ${HELPERS}`;
const PACK_FIX = `domainPluginDirOf(frameworkDir, name) from ${HELPERS}`;
const PATH_CALLS = [
  "join",
  "resolve",
  "existsSync",
  "readdirSync",
  "readFileSync",
  "writeFileSync",
  "statSync",
  "lstatSync",
  "mkdirSync",
  "rmSync",
  "cpSync",
  "copyFileSync",
  "realpathSync",
  "readdir",
  "readFile",
  "writeFile",
  "stat",
  "mkdir",
  "rm",
  "cp",
];
const CALL = new RegExp(`(?<![\\w$])(?:${PATH_CALLS.join("|")})\\s*\\(`, "g");
const SEGMENT = /(?:^|\/)plugin(?:\/|$)/;
/** Test code, not scanned: tests, their support modules and fixtures. */
const TEST_CODE = /(?:\.test|-test-support|\.fixture)\.js$/;

/** Replace src[from, to) by spaces in `out`, keeping newlines so offsets and lines stay put.
 * @param {string[]} out @param {string} src @param {number} from @param {number} to */
function blank(out, src, from, to) {
  for (let k = from; k < to; k++) if (src[k] !== "\n") out[k] = " ";
}

/** Read the `${ … }` of a template starting at `i` (on the `$`): the index after its `}`.
 * @param {string} src @param {number} i @returns {number} */
function skipSubstitution(src, i) {
  let depth = 0;
  for (let k = i + 1; k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) return k + 1;
  }
  return src.length;
}

/** Read the string or template literal whose quote is at `i`. A plain string ends at its quote or
 * the line's end; a template's `${}` reads as `*`.
 * @param {string} src @param {number} i @returns {Literal} */
function readLiteral(src, i) {
  const quote = src[i];
  let text = "";
  let k = i + 1;
  while (k < src.length && src[k] !== quote) {
    if (quote !== "`" && src[k] === "\n") break;
    if (src[k] === "\\") {
      text += src[k + 1] ?? "";
      k += 2;
    } else if (quote === "`" && src[k] === "$" && src[k + 1] === "{") {
      text += "*";
      k = skipSubstitution(src, k);
    } else text += src[k++];
  }
  return { start: i, end: Math.min(k + 1, src.length), text };
}

/** The source with comments and literal contents blanked, plus every string/template literal.
 * @param {string} src @returns {{ masked: string, literals: Literal[] }} */
export function maskSource(src) {
  const out = src.split("");
  /** @type {Literal[]} */
  const literals = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    let end = i + 1;
    if (c === "/" && n === "/") {
      const nl = src.indexOf("\n", i);
      end = nl < 0 ? src.length : nl;
      blank(out, src, i, end);
    } else if (c === "/" && n === "*") {
      const close = src.indexOf("*/", i + 2);
      end = close < 0 ? src.length : close + 2;
      blank(out, src, i, end);
    } else if (c === '"' || c === "'" || c === "`") {
      const lit = readLiteral(src, i);
      literals.push(lit);
      end = lit.end;
      blank(out, src, i + 1, end - 1);
    }
    i = end;
  }
  return { masked: out.join(""), literals };
}

/** Index of the `)` closing the `(` at `open` in masked code. @param {string} masked @param {number} open */
function closeParen(masked, open) {
  let depth = 0;
  for (let k = open; k < masked.length; k++) {
    if (masked[k] === "(") depth++;
    else if (masked[k] === ")" && --depth === 0) return k;
  }
  return masked.length;
}

/** Hand-built framework/pack plugin paths in one JS source, each with its line and the call to use.
 * @param {string} src @returns {PluginPathHit[]} */
export function findPluginPaths(src) {
  const { masked, literals } = maskSource(src);
  /** @type {Map<number, PluginPathHit>} */
  const hits = new Map();
  for (const m of masked.matchAll(CALL)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = closeParen(masked, open);
    const args = literals.filter((l) => l.start > open && l.start < close);
    const pack = args.some((l) => l.text === "domains" || /(?:^|\/)domains\//.test(l.text));
    for (const l of args) {
      if (hits.has(l.start) || !(l.text === "plugin" || SEGMENT.test(l.text))) continue;
      const line = src.slice(0, l.start).split("\n").length;
      const text = src.split("\n")[line - 1]?.trim() ?? "";
      hits.set(l.start, { line, text, fix: pack ? PACK_FIX : FRAMEWORK_FIX });
    }
  }
  return [...hits.values()].sort((a, b) => a.line - b.line);
}

/** Non-test JS files (TEST_CODE skipped) under `dir`, recursively. @param {string} dir @returns {string[]} */
function jsFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".js") && !TEST_CODE.test(e.name))
    .map((e) => path.join(e.parentPath, e.name))
    .filter((f) => !f.split(path.sep).includes("node_modules"));
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const files = ["ui/server", "ui/lib"].flatMap((d) => jsFiles(path.join(root, d)));
  let count = 0;
  for (const file of files) {
    const rel = path.relative(root, file).split(path.sep).join("/");
    if (rel === HELPERS) continue;
    for (const hit of findPluginPaths(readFileSync(file, "utf8"))) {
      count++;
      console.error(
        `✗ ${rel}:${hit.line}: hand-built plugin path: ${hit.text}\n    call ${hit.fix}`,
      );
    }
  }
  if (count) {
    console.error(
      `✗ plugin-paths: ${count} hand-built plugin path(s); the plugin folders come from ${HELPERS}`,
    );
    process.exit(1);
  }
  console.log(`✓ plugin-paths: ${files.length} files, no hand-built plugin path`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
