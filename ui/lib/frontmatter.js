// Minimal YAML-frontmatter reader for markdown records — the OKF subset the library
// emits (see plugin/library/README.md): flat `key: value` scalars, inline `[a, b]`
// arrays (also wrapped over several lines up to the line holding `]`, trailing comma ok, a quoted comma kept), and single-level inline `{k: v}` mappings (OKF v0.2 `generated`). Deeper nesting
// is out of scope on purpose; records that need structure put it in the body. A CRLF
// block reads the same as LF. Shared by the live inventory (project-state.js) and the
// library gate (gen-library-index.js) so both read the exact same fields.

/** @typedef {string | string[] | Record<string, string>} FrontmatterValue */
/** @typedef {Record<string, FrontmatterValue>} FrontmatterData */

/**
 * Strip one layer of matching quotes off a YAML scalar and decode what the writer escapes:
 * `\\` and `\"` inside double quotes, `''` inside single quotes.
 * @param {string} s
 */
function unquote(s) {
  const t = s.trim();
  if (t.length < 2 || (t[0] !== '"' && t[0] !== "'") || !t.endsWith(t[0])) return t;
  const inner = t.slice(1, -1);
  return t[0] === "'" ? inner.replaceAll("''", "'") : inner.replace(/\\(["\\])/g, "$1");
}

/**
 * Parse a single-level inline mapping body (the text between `{` and `}`). Pairs split on
 * `,`, each pair on its FIRST `:` so values like `human:arthur` survive.
 * @param {string} inner
 * @returns {Record<string, string>}
 */
function parseMapping(inner) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const pair of inner.split(",")) {
    const at = pair.indexOf(":");
    if (at === -1) continue;
    const k = unquote(pair.slice(0, at));
    if (k) out[k] = unquote(pair.slice(at + 1));
  }
  return out;
}

/**
 * Index of the first `]` outside a `"…"` or `'…'` quote, or -1 (an unclosed quote hides the rest).
 * @param {string} s
 */
export function listEnd(s) {
  return outsideQuotes(s, "]")[0] ?? -1;
}

/**
 * Indexes of each `ch` outside a `"…"` or `'…'` quote (an unclosed quote hides the rest). Inside
 * double quotes a backslash escapes the next character, so `\"` does not close the quote.
 * @param {string} s @param {string} ch
 * @returns {number[]}
 */
function outsideQuotes(s, ch) {
  /** @type {number[]} */
  const at = [];
  let quote = "";
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quote === '"' && c === "\\") i += 1;
    else if (quote) quote = c === quote ? "" : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === ch) at.push(i);
  }
  return at;
}

/** Split on each `,` outside quotes, so `["a, b", c]` holds two items. @param {string} s */
function splitItems(s) {
  const cuts = [-1, ...outsideQuotes(s, ","), s.length];
  return cuts.slice(1).map((end, i) => s.slice((cuts[i] ?? -1) + 1, end));
}

/**
 * Parse one trimmed value: inline list, single-level mapping, else a scalar. A `{` inside
 * the braces is deeper nesting, so the whole value stays a string. A list whose closing `]`
 * (found quote-aware) is not its last character stays a string too.
 * @param {string} value
 * @returns {FrontmatterValue}
 */
function parseValue(value) {
  if (value.startsWith("[") && listEnd(value) === value.length - 1) {
    return splitItems(value.slice(1, -1))
      .map((v) => unquote(v))
      .filter(Boolean);
  }
  if (value.startsWith("{") && value.endsWith("}") && !value.slice(1, -1).includes("{")) {
    return parseMapping(value.slice(1, -1));
  }
  return unquote(value);
}

/** A `key: value` line (the key at column 0). */
const KEY = /^([A-Za-z][\w-]*):\s*(.*)$/;

/**
 * Parse the lines of a frontmatter block (fences excluded) into data.
 * @param {string} block
 * @returns {FrontmatterData}
 */
function parseBlock(block) {
  /** @type {FrontmatterData} */
  const data = {};
  const lines = block.split("\n").map((l) => l.replace(/\r$/, ""));
  for (let i = 0; i < lines.length; i += 1) {
    const m = (lines[i] ?? "").match(KEY);
    const key = m?.[1];
    if (!key) continue;
    const read = readValue(lines, i, (m?.[2] ?? "").trim());
    i = read.last;
    data[key] = parseValue(read.value);
  }
  return data;
}

/**
 * One key's whole value from line `at` on: a flow list wrapped over several lines (prettier's
 * shape, `key:` then `[` … `]`) is joined up to its quote-aware closing `]`; a column-0 `key:`
 * line always starts a new key.
 * @param {string[]} lines @param {number} at  the key's line @param {string} first  its inline value
 * @returns {{ value: string, last: number }}  last = the last line consumed
 */
function readValue(lines, at, first) {
  let i = at;
  let value = first;
  if (value === "" && lines[i + 1]?.trim().startsWith("[")) value = (lines[++i] ?? "").trim();
  while (value.startsWith("[") && listEnd(value) === -1 && i + 1 < lines.length) {
    if (KEY.test(lines[i + 1] ?? "")) break;
    value = `${value} ${(lines[++i] ?? "").trim()}`;
  }
  return { value, last: i };
}

/**
 * The index of the last line the reader takes as the value of the key on line `at` (the same
 * rule parseBlock reads by), so a caller can tell which lines the reader reads and which it ignores.
 * @param {string[]} lines  the frontmatter block's lines, fences excluded @param {number} at
 */
export function valueEnd(lines, at) {
  const clean = lines.map((l) => l.replace(/\r$/, ""));
  return readValue(clean, at, (clean[at]?.match(KEY)?.[2] ?? "").trim()).last;
}

/**
 * The text between a document's `---` fences (fences excluded) and the index of the `\n` before
 * the closing fence, or null when there is no block.
 * @param {string} text
 * @returns {{ block: string, close: number } | null}
 */
export function frontmatterBlock(text) {
  const open = text.startsWith("---\n") ? 4 : text.startsWith("---\r\n") ? 5 : 0;
  const close = open ? text.indexOf("\n---", open) : -1;
  return close === -1 ? null : { block: text.slice(open, close), close };
}

/**
 * Split a `---`-fenced frontmatter block off a markdown document. Returns
 * `data: null` (and the untouched text as `body`) when there is no block.
 * @param {string} text
 * @returns {{ data: FrontmatterData | null, body: string }}
 */
export function parseFrontmatter(text) {
  const fm = frontmatterBlock(text);
  if (!fm) return { data: null, body: text };
  const { block, close } = fm;
  const data = parseBlock(block);
  // close + 4 sits on the char right after the closing `---`; skip its newline if present.
  const after = text.slice(close + 4);
  const skip = after.startsWith("\n") ? 1 : after.startsWith("\r\n") ? 2 : 0;
  return { data, body: after.slice(skip) };
}

/** First characters a plain YAML scalar may not have (a `-`, `?` or `:` only before a space). */
const BAD_START = /^([[\]{}#&*!|>'"%@`,]|[-?:](\s|$))/;
/** Texts YAML 1.2 (core schema) reads as null, a boolean or a number, not as the string. */
const NOT_TEXT = [
  /^(~|null|Null|NULL|true|True|TRUE|false|False|FALSE)$/,
  /^[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?$/,
  /^(0o[0-7]+|0x[0-9a-fA-F]+|[-+]?\.(inf|Inf|INF)|\.(nan|NaN|NAN))$/,
];

/**
 * Whether a string must be quoted to read back the same in real YAML and in this reader: an
 * empty or space-edged text, a bad first character, `: ` or ` #` inside, a trailing `:`, a
 * non-text word, a backslash; inside a flow list or mapping also `,`, `[`, `]`, `{`, `}` and any
 * quote (this reader's item scanner would take it for the start of a quoted part).
 * @param {string} s @param {boolean} flow
 */
function needsQuotes(s, flow) {
  if (s === "" || s !== s.trim() || BAD_START.test(s) || /:(\s|$)|\s#|\\/.test(s)) return true;
  return NOT_TEXT.some((re) => re.test(s)) || (flow && /[,[\]{}"']/.test(s));
}

/**
 * One scalar as the writer prints it: plain when that reads back the same, else quoted the way
 * prettier keeps it: single quotes when it holds a backslash (no escapes in them), else double
 * quotes unless it holds more `"` than `'`.
 * @param {string} s @param {boolean} [flow]  a list or mapping item
 */
export function formatScalar(s, flow = false) {
  if (!needsQuotes(s, flow)) return s;
  const doubles = s.split('"').length;
  const singles = s.split("'").length;
  if (s.includes("\\") || doubles > singles) return `'${s.replaceAll("'", "''")}'`;
  return `"${s.replaceAll('"', '\\"')}"`;
}

/** Render one value in the same subset the parser reads. @param {FrontmatterValue} v */
export function formatValue(v) {
  if (Array.isArray(v)) return `[${v.map((x) => formatScalar(x, true)).join(", ")}]`;
  if (typeof v === "object") {
    const pairs = Object.entries(v).map(([k, x]) => `${k}: ${formatScalar(x, true)}`);
    return pairs.length ? `{ ${pairs.join(", ")} }` : "{}";
  }
  return formatScalar(v);
}

/**
 * Set (or add) frontmatter keys in place, keeping every other line and the body untouched.
 * A document with no frontmatter gets a new block. The write side of the subset above.
 * @param {string} text
 * @param {FrontmatterData} patch
 * @returns {string}
 */
export function setFrontmatterFields(text, patch) {
  const close = text.startsWith("---\n") ? text.indexOf("\n---", 4) : -1;
  const lines = close === -1 ? [] : text.slice(4, close).split("\n");
  const rest = close === -1 ? `\n${text}` : text.slice(close);
  for (const [key, value] of Object.entries(patch)) {
    const line = `${key}: ${formatValue(value)}`;
    const at = lines.findIndex((l) => l.startsWith(`${key}:`));
    if (at === -1) lines.push(line);
    else lines[at] = line;
  }
  return close === -1 ? `---\n${lines.join("\n")}\n---${rest}` : `---\n${lines.join("\n")}${rest}`;
}
