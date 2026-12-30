// Whether a project entry of a config can set a worker limit the text does not show (#343).
// Where a limit can come from (the entry, its `test` block, the limit keys and everything
// below them) only a plain literal is read: strings, numbers, true, false, null, undefined, and
// objects and arrays of them. Anything else there (a name, a call, a spread, a parenthesised
// expression, a shorthand or computed key, a template with `${`) is code whose value a text
// read cannot know. The value of any other key is not read. Reads the masked code of codeOf
// (doctor-test-workers.config.js), with its string literals by start offset.

/** @typedef {import("./doctor-test-workers.config.js").Literal} Literal */
/** @typedef {{ code: string, strings: Map<number, Literal>, i: number, why: string | null }} State */

const KEYWORD = /^(?:true|false|null|undefined)(?![\w$])/;
const NUMBER = /^-?\d+(?:\.\d+)?(?![\w$])/;

/** @param {State} s */
function skip(s) {
  while (s.i < s.code.length && /\s/.test(s.code[s.i] ?? "")) s.i++;
}

/** Fail with `why`, once. @param {State} s @param {string} why @returns {false} */
function fail(s, why) {
  s.why ??= why;
  return false;
}

/** A string literal at s.i: a template with `${` is code. maskSource gives each `${…}` of a
 * template as `*`, so a template with a `*` is taken as code too (a "could not check" at worst).
 * @param {State} s */
function stringAt(s) {
  const lit = s.strings.get(s.i);
  if (!lit) return fail(s, "an entry has a value computed in code");
  if (s.code[s.i] === "`" && lit.text.includes("*"))
    return fail(s, "an entry has a value computed in code");
  s.i = lit.end;
  return true;
}

/** @param {State} s @returns {boolean} */
function value(s) {
  skip(s);
  const c = s.code[s.i] ?? "";
  if (c === "{") return object(s);
  if (c === "[") return array(s);
  if (c === '"' || c === "'" || c === "`") return stringAt(s);
  if (s.code.startsWith("...", s.i)) return fail(s, "an entry has a spread inside");
  const rest = s.code.slice(s.i, s.i + 40);
  const m = KEYWORD.exec(rest) ?? NUMBER.exec(rest);
  if (!m) return fail(s, "an entry has a value computed in code");
  s.i += m[0].length;
  return true;
}

/** @param {State} s @returns {boolean} */
function array(s) {
  s.i++;
  for (;;) {
    skip(s);
    if (s.code[s.i] === "]") return Boolean(++s.i);
    if (!value(s)) return false;
    skip(s);
    if (s.code[s.i] === ",") s.i++;
    else if (s.code[s.i] !== "]") return fail(s, "an entry has a value computed in code");
  }
}

/** @param {State} s @returns {boolean} */
function object(s) {
  s.i++;
  for (;;) {
    skip(s);
    if (s.code[s.i] === "}") return Boolean(++s.i);
    if (s.code.startsWith("...", s.i)) return fail(s, "an entry has a spread inside");
    const c = s.code[s.i] ?? "";
    if (c === '"' || c === "'") {
      if (!stringAt(s)) return false;
    } else {
      const key = /^[\w$]+/.exec(s.code.slice(s.i, s.i + 200));
      if (!key) return fail(s, "an entry has a value computed in code");
      s.i += key[0].length;
    }
    skip(s);
    if (s.code[s.i] !== ":") return fail(s, "an entry has a value computed in code");
    s.i++;
    if (!value(s)) return false;
    skip(s);
    if (s.code[s.i] === ",") s.i++;
    else if (s.code[s.i] !== "}") return fail(s, "an entry has a value computed in code");
  }
}

/** The keys whose value can set a worker limit, in a project entry or its `test` block. */
const LIMIT_KEYS = new Set(["test", "extends", "poolOptions", "maxWorkers", "minWorkers", "pool", "fileParallelism", "maxForks", "maxThreads", "singleFork", "singleThread"]); // prettier-ignore

/** Step over any value (code too) up to the `,` or closing bracket at its own depth; strings
 * and comments are blank in the masked code. @param {State} s */
function skipValue(s) {
  let depth = 0;
  for (; s.i < s.code.length; s.i++) {
    const c = s.code[s.i] ?? "";
    if ("{([".includes(c)) depth++;
    else if ("})]".includes(c)) {
      if (depth === 0) return;
      depth--;
    } else if (c === "," && depth === 0) return;
  }
}

/** The key at s.i (a word or a quoted name) and its colon; null (failed) for a computed key or
 * a shorthand. @param {State} s @returns {string | null} */
function keyAt(s) {
  const c = s.code[s.i] ?? "";
  const lit = c === '"' || c === "'" ? s.strings.get(s.i) : undefined;
  const key = lit ? lit.text : /^[\w$]+/.exec(s.code.slice(s.i, s.i + 200))?.[0];
  if (!key) return (fail(s, "an entry has a value computed in code"), null);
  s.i = lit ? lit.end : s.i + key.length;
  skip(s);
  if (s.code[s.i] !== ":") return (fail(s, "an entry has a value computed in code"), null);
  s.i++;
  skip(s);
  return key;
}

/** The value of `key` in an entry: `test` is read like the entry, a limit key must be a plain
 * literal, any other value is stepped over. @param {State} s @param {string} key */
function entryValue(s, key) {
  if (key === "test")
    return s.code[s.i] === "{" ? entryObject(s) : fail(s, "an entry has a value computed in code");
  if (LIMIT_KEYS.has(key)) return value(s);
  skipValue(s);
  return true;
}

/** A project entry object, or its `test` block: a spread, a computed key or a shorthand here,
 * or a non-literal value of a key that can set a limit, is code; any other key's value is
 * stepped over, whatever it is (`exclude: [...configDefaults.exclude]` sets no limit).
 * @param {State} s @returns {boolean} */
function entryObject(s) {
  s.i++;
  for (;;) {
    skip(s);
    if (s.code[s.i] === "}") return Boolean(++s.i);
    if (s.code.startsWith("...", s.i)) return fail(s, "an entry has a spread inside");
    const key = keyAt(s);
    if (key === null || !entryValue(s, key)) return false;
    skip(s);
    if (s.code[s.i] === ",") s.i++;
    else if (s.code[s.i] !== "}") return fail(s, "an entry has a value computed in code");
  }
}

/** Null when code[from, to) is one project entry object, optionally inside `defineProject(` or
 * `defineConfig(` (they return their argument), where nothing that can set a limit is code; else
 * why not. Any other call around an entry may change it: code.
 * @param {string} code @param {Map<number, Literal>} strings @param {number} from
 * @param {number} to @returns {string | null} */
export function entryWhy(code, strings, from, to) {
  const call = /^(?:defineProject|defineConfig)\s*\(\s*/.exec(code.slice(from, to));
  /** @type {State} */
  const s = { code: code.slice(0, to), strings, i: from + (call ? call[0].length : 0), why: null };
  skip(s);
  if (s.code[s.i] !== "{") return "an entry comes from code";
  if (!entryObject(s)) return s.why ?? "an entry has a value computed in code";
  skip(s);
  if (call && s.code[s.i] === ")") s.i++;
  skip(s);
  return s.i >= to ? null : "an entry has a value computed in code";
}
