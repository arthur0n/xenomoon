// Unused-style guard (bare node): every class (.x) and id (#x) selector in a page stylesheet under ui/
// must be named by a page source under ui/app (.js/.jsx/.html, tests excluded) as a whole word, or
// start with a RUNTIME prefix whose builder file still builds it. Each message says what to do.
//   node ui/styles.check.js        # exits 1 (and lists the unused selectors) on any finding
// Importing this file runs nothing; the pure functions below are exported for tests.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** @typedef {{ prefix: string, files: string[] }} RuntimeEntry */
/** @typedef {{ kind: "." | "#", name: string, line: number }} SelectorName */

// Class names built while the page runs: a name starting with `prefix` is used. Each builder file
// (paths from the repo root) must hold the text `<prefix>${` outside comments, which proves code shape only.
// A prefix needs one `.js` witness file (JSX text is not read); other files may also build it.
/** @type {RuntimeEntry[]} */
export const RUNTIME = [
  {
    prefix: "status-",
    files: [
      "ui/app/src/features/tasks/tasks-view.js",
      "ui/app/src/features/project/project-view.js",
    ],
  },
  { prefix: "owner-", files: ["ui/app/src/features/tasks/tasks-view.js"] },
  {
    prefix: "verb-",
    files: ["ui/app/src/features/activity/activity-view.js"],
  },
];

const SOURCE = /\.(js|jsx|html)$/;
// At-rules whose block holds more rules (entered), and at-rules whose block holds no selector
// (skipped). Any other at-rule with a block is refused: what the check cannot read, it reports.
const GROUP_AT = /^@(media|supports|layer|container|document)\b/i;
const SKIP_AT = /^@(-webkit-)?(keyframes|font-face|property|counter-style)\b/i;
const NAME = /([.#])(-?[_a-zA-Z][\w-]*)/g;
const NOT_READ = "is not read by ui/styles.check.js:";

/**
 * The text with each comment blanked to spaces (newlines kept, so line numbers stay true), and the
 * comment or string that is never closed (it runs to the end of the file), if any. Read in one pass:
 * '…' and "…" strings and backslash escapes are kept whole, so a quoted `/*` opens nothing.
 * @param {string} text
 * @returns {{ text: string, open: { line: number, what: string, fix: string } | null }}
 */
export function blankCssComments(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const comment = text.startsWith("/*", i);
    let end = i + 1;
    if (c === '"' || c === "'") end = stringEnd(text, i) + 1;
    else if (c === "\\") end = Math.min(i + 2, text.length);
    else if (comment) {
      const close = text.indexOf("*/", i + 2);
      end = close === -1 ? text.length + 1 : close + 2;
    }
    if (end > text.length) {
      // Never closed: the rest is blanked (not read) and reported.
      const kind = comment ? "comment" : "string";
      const what = `a ${kind} opened here is never closed, so the rest of the file`;
      const rest = text.slice(i).replace(/[^\n]/g, " ");
      return {
        text: out + rest,
        open: { line: countLines(text, i) + 1, what, fix: `close the ${kind}` },
      };
    }
    const piece = text.slice(i, end);
    out += comment ? piece.replace(/[^\n]/g, " ") : piece;
    i = end;
  }
  return { text: out, open: null };
}

/**
 * Index of the quote that closes the string opened at `i` (text.length when unclosed).
 * @param {string} text
 * @param {number} i
 * @returns {number}
 */
function stringEnd(text, i) {
  let j = i + 1;
  while (j < text.length && text[j] !== text[i]) j += text[j] === "\\" ? 2 : 1;
  return j;
}

/**
 * The selector text with each attribute selector `[…]` blanked to spaces (newlines kept); quoted
 * values and backslash escapes inside the brackets are skipped, so a quoted `]` does not close it.
 * @param {string} prelude
 * @returns {string}
 */
function blankAttributes(prelude) {
  let out = "";
  let i = 0;
  while (i < prelude.length) {
    if (prelude[i] !== "[") {
      out += prelude[i++];
      continue;
    }
    let j = i + 1;
    while (j < prelude.length && prelude[j] !== "]") {
      const c = prelude[j];
      j = c === '"' || c === "'" ? stringEnd(prelude, j) + 1 : j + (c === "\\" ? 2 : 1);
    }
    out += prelude.slice(i, j + 1).replace(/[^\n]/g, " ");
    i = j + 1;
  }
  return out;
}

/**
 * Every class and id name a selector list names, with its line; attribute selectors are blanked.
 * @param {string} clean the selector text before `{`, attribute selectors already blanked
 * @param {number} line the line the prelude starts on
 * @returns {SelectorName[]}
 */
function namesInSelector(clean, line) {
  return [...clean.matchAll(NAME)].map((m) => ({
    kind: /** @type {"." | "#"} */ (m[1]),
    name: m[2] ?? "",
    line: line + clean.slice(0, m.index).split("\n").length - 1,
  }));
}

/**
 * One pass over a stylesheet: every class and id selector name with its 1-based line, and every
 * block the check cannot read (a rule nested in a style rule, an unknown at-rule block, an escaped
 * selector name) as `{ line, what, fix }`. Declarations, comments, strings and SKIP_AT blocks are not read.
 * @param {string} css
 * @returns {{ names: SelectorName[], refused: { line: number, what: string, fix: string }[] }}
 */
function scanSheet(css) {
  const { text, open } = blankCssComments(css);
  /** @type {SelectorName[]} */
  const names = [];
  /** @type {{ line: number, what: string, fix: string }[]} */
  const refused = [];
  /** @type {("rules" | "style" | "skip")[]} what the open block holds */
  const stack = [];
  let start = 0;
  let line = 1;
  let startLine = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "\\") {
      const end = c === "\\" ? i + 1 : stringEnd(text, i);
      line += countLines(text.slice(i, end + 1), end + 1 - i);
      i = end;
    } else if (c === "\n") line++;
    else if (c === "{") {
      const prelude = text.slice(start, i);
      const lead = prelude.length - prelude.trimStart().length;
      const at = startLine + countLines(prelude, lead);
      stack.push(openBlock(prelude.slice(lead), at, stack.at(-1) ?? "rules", names, refused));
    } else if (c === "}") stack.pop();
    if (c === "{" || c === "}" || c === ";") {
      start = i + 1;
      startLine = line;
    }
  }
  if (open) refused.push(open);
  return { names, refused };
}

/**
 * Reads one block's prelude: pushes its names or what is refused, and returns what the block holds.
 * @param {string} prelude the text before `{`, leading space removed
 * @param {number} line the line the prelude starts on
 * @param {"rules" | "style" | "skip"} outer what the enclosing block holds
 * @param {SelectorName[]} names
 * @param {{ line: number, what: string, fix: string }[]} refused
 * @returns {"rules" | "style" | "skip"}
 */
function openBlock(prelude, line, outer, names, refused) {
  const head = prelude.trim();
  if (outer === "skip") return "skip";
  if (outer === "style") {
    refused.push({
      line,
      what: "a rule nested inside a style rule",
      fix: "write the rule without nesting",
    });
    return "skip";
  }
  if (head.startsWith("@")) {
    if (GROUP_AT.test(head)) return "rules";
    if (!SKIP_AT.test(head)) {
      refused.push({
        line,
        what: `the at-rule ${head.split(/[\s({]/)[0]}`,
        fix: "write its rules outside it, or add the at-rule to GROUP_AT (its block holds rules) or SKIP_AT (it holds no selector) in ui/styles.check.js",
      });
    }
    return "skip";
  }
  const clean = blankAttributes(prelude);
  if (clean.includes("\\")) {
    refused.push({ line, what: "an escaped selector name", fix: "write the name without escapes" });
  }
  names.push(...namesInSelector(clean, line));
  return "style";
}

/**
 * Every class and id selector name in a stylesheet, with its 1-based line (see scanSheet).
 * @param {string} css
 * @returns {SelectorName[]}
 */
export function selectorNames(css) {
  return scanSheet(css).names;
}

/**
 * A finding for each block of the stylesheet the check cannot read; each says what to do.
 * @param {string} file path as shown in the message
 * @param {string} css
 * @returns {string[]}
 */
export function unreadRules(file, css) {
  return scanSheet(css).refused.map((r) => `${file}:${r.line} — ${r.what} ${NOT_READ} ${r.fix}`);
}

/**
 * Newlines in the first `n` characters of `text`.
 * @param {string} text
 * @param {number} n
 * @returns {number}
 */
function countLines(text, n) {
  return text.slice(0, n).split("\n").length - 1;
}

/**
 * Every whole word in the texts: letters, digits, `_` and `-` are word characters.
 * @param {string[]} texts
 * @returns {Set<string>}
 */
export function wordsOf(texts) {
  /** @type {Set<string>} */
  const words = new Set();
  for (const t of texts) for (const m of t.matchAll(/[A-Za-z0-9_-]+/g)) words.add(m[0]);
  return words;
}

/**
 * One finding per unused name per stylesheet, at its first line (later lines listed).
 * @param {{ path: string, text: string }[]} sheets path as shown in the message
 * @param {string[]} sources page source texts
 * @param {RuntimeEntry[]} runtime
 * @returns {string[]}
 */
export function unusedSelectors(sheets, sources, runtime) {
  const words = wordsOf(sources);
  const used = (/** @type {string} */ name) =>
    words.has(name) || runtime.some((r) => name.startsWith(r.prefix));
  const out = [];
  for (const sheet of sheets) {
    /** @type {Map<string, number[]>} */
    const lines = new Map();
    for (const s of selectorNames(sheet.text)) {
      if (used(s.name)) continue;
      const key = s.kind + s.name;
      lines.set(key, [...(lines.get(key) ?? []), s.line]);
    }
    for (const [key, at] of lines) {
      const also = at.length > 1 ? ` (also at lines ${at.slice(1).join(", ")})` : "";
      out.push(
        `${sheet.path}:${at[0]} — ${key}${also} is named by no page source: delete the selector, or use the name in a page under ui/app/src, or (a name built at run time) add its prefix and builder file to RUNTIME in ui/styles.check.js`,
      );
    }
  }
  return out;
}

/**
 * The JS text with `//` and `/*` comments removed, read in one pass: '…', "…" and template literals
 * are kept whole (a template's `${…}` is code again, its comments dropped). Regex literals are not
 * recognised: a `/` that does not open a comment is kept as text.
 * @param {string} text
 * @returns {string}
 */
export function stripJsComments(text) {
  return jsCode(text, 0, false)[0];
}

/**
 * JS code from `i` with comments dropped, up to the end (or, when `inner`, to the `}` closing a `${`).
 * @param {string} text
 * @param {number} i
 * @param {boolean} inner
 * @returns {[string, number]} the kept text and the index after it
 */
function jsCode(text, i, inner) {
  let out = "";
  let depth = 0;
  while (i < text.length) {
    const c = text[i];
    const piece = jsPiece(text, i);
    if (piece) {
      out += piece[0];
      i = piece[1];
      continue;
    }
    if (inner && c === "}" && depth === 0) return [out, i];
    depth += c === "{" ? 1 : c === "}" ? -1 : 0;
    out += c;
    i++;
  }
  return [out, i];
}

/**
 * The comment (kept as "" or " "), string or template literal that starts at `i`, or null.
 * @param {string} text
 * @param {number} i
 * @returns {[string, number] | null} the kept text and the index after it
 */
function jsPiece(text, i) {
  const c = text[i];
  const two = text.slice(i, i + 2);
  if (two === "//") {
    const end = text.indexOf("\n", i);
    return ["", end === -1 ? text.length : end];
  }
  if (two === "/*") {
    const end = text.indexOf("*/", i + 2);
    return [" ", end === -1 ? text.length : end + 2];
  }
  if (c === "`") return jsTemplate(text, i);
  if (c !== "'" && c !== '"') return null;
  let j = i + 1;
  while (j < text.length && text[j] !== c && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
  return [text.slice(i, j + 1), j + 1];
}

/**
 * A template literal opened at `i`, kept whole with its `${…}` code read by jsCode.
 * @param {string} text
 * @param {number} i
 * @returns {[string, number]} the kept text and the index after the closing backtick
 */
function jsTemplate(text, i) {
  let out = "`";
  i++;
  while (i < text.length) {
    const c = text[i];
    if (c === "`") return [`${out}\``, i + 1];
    if (c === "\\") {
      out += text.slice(i, i + 2);
      i += 2;
    } else if (text.startsWith("${", i)) {
      const [kept, next] = jsCode(text, i + 2, true);
      out += `\${${kept}}`;
      i = next + 1;
    } else {
      out += c;
      i++;
    }
  }
  return [out, i];
}

/**
 * A finding for each RUNTIME builder file that is not a `.js` file, is missing or no longer holds `<prefix>${`.
 * @param {RuntimeEntry[]} runtime
 * @param {Record<string, string | undefined>} texts builder file path → its text (undefined: unreadable)
 * @returns {string[]}
 */
export function staleRuntime(runtime, texts) {
  const out = [];
  for (const { prefix, files = [] } of runtime) {
    if (!prefix) {
      out.push(
        "ui/styles.check.js RUNTIME — an entry has an empty prefix: it would exempt every name; give the entry the prefix its builder file builds, or remove the entry",
      );
      continue;
    }
    if (!files.length) {
      out.push(
        `ui/styles.check.js RUNTIME — ${prefix} names no builder file: name the .js file that builds ${prefix}…, or remove the entry`,
      );
    }
    for (const file of files) {
      if (!file.endsWith(".js")) {
        out.push(
          `ui/styles.check.js RUNTIME — ${file} is not a .js file: JSX text is not read by the check; name a .js file that builds ${prefix}…, or move the class-building expression into a .js helper and name that`,
        );
        continue;
      }
      const text = texts[file];
      if (text !== undefined && stripJsComments(text).includes(`${prefix}\${`)) continue;
      out.push(
        `ui/styles.check.js RUNTIME — ${file} ${text === undefined ? "cannot be read" : `no longer holds ${prefix}\${ outside comments`}: the list entry is stale; remove the file from the "${prefix}" entry (or the entry, when no file builds the prefix), or name the file that builds it now`,
      );
    }
  }
  return out;
}

/**
 * Every file under `dir` (repo-relative, `/`-separated) that `keep` accepts; node_modules, `.build*`
 * folders and ui/app/dist are not entered.
 * @param {string} root repo root
 * @param {string} dir repo-relative folder
 * @param {(rel: string) => boolean} keep
 * @returns {string[]}
 */
function walk(root, dir, keep) {
  const out = [];
  for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    const skip = e.name === "node_modules" || e.name.startsWith(".build") || rel === "ui/app/dist";
    if (e.isDirectory() && !skip) out.push(...walk(root, rel, keep));
    else if (e.isFile() && keep(rel)) out.push(rel);
  }
  return out;
}

/**
 * Every finding for the repo at `root`: unread stylesheet blocks, unused selectors, then stale RUNTIME entries.
 * @param {string} root repo root
 * @param {RuntimeEntry[]} [runtime]
 * @returns {string[]}
 */
export function checkStyles(root, runtime = RUNTIME) {
  const read = (/** @type {string} */ rel) => readFileSync(path.join(root, rel), "utf8");
  const sheets = walk(root, "ui", (rel) => rel.endsWith(".css")).map((p) => ({
    path: p,
    text: read(p),
  }));
  const sources = walk(root, "ui/app", (rel) => SOURCE.test(rel) && !/\.test\./.test(rel));
  /** @type {Record<string, string | undefined>} */
  const builders = {};
  for (const file of runtime.flatMap((r) => r.files ?? [])) {
    try {
      builders[file] = read(file);
    } catch {
      builders[file] = undefined;
    }
  }
  return [
    ...sheets.flatMap((s) => unreadRules(s.path, s.text)),
    ...unusedSelectors(sheets, sources.map(read), runtime),
    ...staleRuntime(runtime, builders),
  ];
}

if (import.meta.main) {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const findings = checkStyles(root);
  for (const f of findings) console.log(f);
  if (findings.length) process.exit(1);
  console.log("ok  every class and id selector in ui/ stylesheets is named by a page source");
}
