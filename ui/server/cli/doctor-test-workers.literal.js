// Whether a piece of config code is a plain literal (#343): an object or array of strings,
// numbers, true, false, null and undefined, nested to any depth. Anything else (a name, a call,
// a spread, a parenthesised expression, a shorthand or computed key, a template with `${`) is
// code whose value a text read cannot know. Reads the masked code of codeOf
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

/** Null when code[from, to) is one plain object literal, optionally inside one call such as
 * `defineProject({ … })`; else why not. @param {string} code
 * @param {Map<number, Literal>} strings @param {number} from @param {number} to
 * @returns {string | null} */
export function objectLiteralWhy(code, strings, from, to) {
  const call = /^[\w$.]+\s*\(\s*/.exec(code.slice(from, to));
  /** @type {State} */
  const s = { code: code.slice(0, to), strings, i: from + (call ? call[0].length : 0), why: null };
  skip(s);
  if (s.code[s.i] !== "{") return "an entry comes from code";
  if (!object(s)) return s.why ?? "an entry has a value computed in code";
  skip(s);
  if (call && s.code[s.i] === ")") s.i++;
  skip(s);
  return s.i >= to ? null : "an entry has a value computed in code";
}
