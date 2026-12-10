// Custom-property guard (bare node): every var(--name) read in a stylesheet under ui/app/src must be
// given a value somewhere: a `--name:` declaration or `@property --name` in a stylesheet there, inline
// `--name:` in ui/app/*.html, or a quoted "--name" / template piece in a page source (tests excluded).
//   node ui/style-tokens.check.js   # exits 1 (and lists each undeclared read) on any finding
// Importing this file runs nothing; the pure functions below are exported for tests.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { blankCssComments, stripJsComments } from "./styles.check.js";

const SRC = "ui/app/src";
const READ = /var\(\s*(--[\w-]+)/g;
const DECLARED = /(--[\w-]+)\s*:/g;
const PROPERTY = /@property\s+(--[\w-]+)/g;
const QUOTED = /(["'])(--[\w-]+)\1/g;
const TEMPLATE = /`[^`]*`/g;
const IN_TEMPLATE = /(var\(\s*)?(--[\w-]+)/g;
const FIX =
  "is read and never declared: declare it in ui/app/src/core/tokens.css or use a token that exists";

/**
 * Every `var(--name` read in a stylesheet, with its 1-based line; comments are not read.
 * @param {string} css
 * @returns {{ name: string, line: number }[]}
 */
export function cssReads(css) {
  const { text } = blankCssComments(css);
  return [...text.matchAll(READ)].map((m) => ({
    name: m[1] ?? "",
    line: text.slice(0, m.index).split("\n").length,
  }));
}

/**
 * Every name a stylesheet (or inline style text) gives a value: `--name:` or `@property --name`.
 * @param {string} css
 * @returns {string[]}
 */
export function cssDeclared(css) {
  const { text } = blankCssComments(css);
  return [...text.matchAll(DECLARED), ...text.matchAll(PROPERTY)].map((m) => m[1] ?? "");
}

/**
 * Every name a JS/JSX source sets: a quoted "--name" or '--name', or `--name` inside a template
 * literal that is not itself a `var(--name` read. A commented-out line sets nothing.
 * @param {string} source
 * @returns {string[]}
 */
export function jsDeclared(source) {
  const js = stripJsComments(source);
  const quoted = [...js.matchAll(QUOTED)].map((m) => m[2] ?? "");
  const templated = [...js.matchAll(TEMPLATE)].flatMap((t) =>
    [...t[0].matchAll(IN_TEMPLATE)].filter((m) => !m[1]).map((m) => m[2] ?? ""),
  );
  return [...quoted, ...templated];
}

/**
 * One finding per read of a name no source declares.
 * @param {{ path: string, text: string }[]} sheets path as shown in the message
 * @param {Set<string>} declared
 * @returns {string[]}
 */
export function undeclaredReads(sheets, declared) {
  return sheets.flatMap((s) =>
    cssReads(s.text)
      .filter((r) => !declared.has(r.name))
      .map((r) => `${s.path}:${r.line}  var(${r.name}) ${FIX}`),
  );
}

/**
 * Every finding for the repo at `root`.
 * @param {string} root repo root
 * @returns {string[]}
 */
export function checkStyleTokens(root) {
  const read = (/** @type {string} */ rel) => readFileSync(path.join(root, rel), "utf8");
  const files = readdirSync(path.join(root, SRC), { recursive: true, encoding: "utf8" })
    .map((f) => `${SRC}/${f.split(path.sep).join("/")}`)
    .filter((f) => !f.includes("/node_modules/"));
  const sheets = files.filter((f) => f.endsWith(".css")).map((p) => ({ path: p, text: read(p) }));
  const sources = files.filter((f) => /\.jsx?$/.test(f) && !/\.test\./.test(f)).map(read);
  const pages = readdirSync(path.join(root, "ui/app"))
    .filter((f) => f.endsWith(".html"))
    .map((f) => read(`ui/app/${f}`));
  const declared = new Set([
    ...sheets.flatMap((s) => cssDeclared(s.text)),
    ...pages.flatMap(cssDeclared),
    ...sources.flatMap(jsDeclared),
  ]);
  return undeclaredReads(sheets, declared);
}

if (import.meta.main) {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const findings = checkStyleTokens(root);
  for (const f of findings) console.log(f);
  if (findings.length) process.exit(1);
  console.log("ok  every var(--name) in ui/app/src stylesheets is declared");
}
