// The worker limit one test config file sets, read from its text (#343). Only the runner's own
// options count (Vitest: inside `test`; Jest: the config itself), the last value wins, and the
// test-runs skill's core-count form (`...(availableParallelism() >= 8 ? { maxWorkers: 4 } : {})`)
// counts. A limit that is computed, conditional or taken from another file, and a config with
// several projects inside, is "unknown" with the reason: a text read cannot settle those.
// Vitest (its published code, 3.2.7, 4.1.12, 5.1.2): up to 3 the pool option wins over
// maxWorkers; from 4 pool options are ignored.
import { maskSource } from "./check-plugin-paths.js";
import { entryWhy } from "./doctor-test-workers.literal.js";

/** @typedef {{ kind: "value", n: number, text: string } | { kind: "none" }
 *   | { kind: "unknown", why: string }} Limit
 * `n` is NaN for a value that is no whole number ("50%"). */

/** @typedef {{ start: number, end: number, text: string }} Literal */
/** @typedef {{ key: string, index: number, valueFrom: number }} Hit */

/** The source with comments and string contents blanked, a quoted key put back as a bare word
 * (so `"maxWorkers": 4` reads like `maxWorkers: 4`), and its string literals by start offset.
 * @param {string} src @returns {{ code: string, strings: Map<number, Literal> }} */
export function codeOf(src) {
  const { masked, literals } = maskSource(src);
  const out = masked.split("");
  /** @type {Map<number, Literal>} */
  const strings = new Map();
  for (const lit of literals) {
    strings.set(lit.start, lit);
    if (!/^[\w$]+$/.test(lit.text) || !/^\s*:/.test(masked.slice(lit.end))) continue;
    const text = lit.text.padEnd(lit.end - lit.start, " ");
    for (let k = 0; k < text.length; k++) out[lit.start + k] = text[k] ?? " ";
  }
  return { code: out.join(""), strings };
}

/** The index after the bracket that closes the one at `open`. @param {string} code
 * @param {number} open @returns {number} */
function closeOf(code, open) {
  let depth = 0;
  for (let k = open; k < code.length; k++) {
    const c = code[k];
    if (c === "{" || c === "(" || c === "[") depth++;
    else if ((c === "}" || c === ")" || c === "]") && --depth === 0) return k + 1;
  }
  return code.length;
}

/** The value text after a key's colon, up to the next `,` or closing bracket at its own depth.
 * @param {string} code @param {number} from @returns {{ text: string, start: number }} */
function valueAt(code, from) {
  let depth = 0;
  let k = from;
  for (; k < code.length; k++) {
    const c = code[k];
    if (c === "{" || c === "(" || c === "[") depth++;
    else if (c === "}" || c === ")" || c === "]") {
      if (depth === 0) break;
      depth--;
    } else if (c === "," && depth === 0) break;
  }
  const raw = code.slice(from, k);
  return { text: raw.trim(), start: from + (raw.length - raw.trimStart().length) };
}

/** The opening `{` of the object that holds offset `at`, or -1. @param {string} code
 * @param {number} at */
function enclosingBrace(code, at) {
  let depth = 0;
  for (let k = at - 1; k >= 0; k--) {
    const c = code[k];
    if (c === "}" || c === ")" || c === "]") depth++;
    else if (c === "{" || c === "(" || c === "[") {
      if (depth === 0) return c === "{" ? k : -1;
      depth--;
    }
  }
  return -1;
}

/** A core count compared with a number, then `?`: the skill's form. */
const CORE_TEST = String.raw`(?:os\.)?(?:availableParallelism\(\s*\)|cpus\(\s*\)\.length)\s*>=?\s*\d+\s*\?`;
const CORE_BRANCH = new RegExp(CORE_TEST + String.raw`\s*$`);
const CORE_VALUE = new RegExp(String.raw`^\(?\s*` + CORE_TEST + String.raw`\s*(\d+)\s*:`);

/** The keys that mean one worker, with the value that does it. */
const ONE_WORKER = /** @type {Record<string, string>} */ ({
  fileParallelism: "false",
  singleFork: "true",
  singleThread: "true",
});

/** Whether the object holding offset `at` sits in a ternary branch (`… ? {` or `… : {`, not a
 * key's own colon `test: {`) other than the skill's core-count form. @param {string} code
 * @param {number} at */
function underCondition(code, at) {
  const open = enclosingBrace(code, at);
  const before = open > 0 ? code.slice(Math.max(0, open - 200), open).trimEnd() : "";
  const branch = /\?$/.test(before) || (/:$/.test(before) && !/[\w$]\s*:$/.test(before));
  return branch && !CORE_BRANCH.test(before);
}

/** The innermost open bracket around offset `at`, or -1. @param {string} code @param {number} at */
function enclosingOpen(code, at) {
  let depth = 0;
  for (let k = at - 1; k >= 0; k--) {
    const c = code[k];
    if (c === "}" || c === ")" || c === "]") depth++;
    else if (c === "{" || c === "(" || c === "[") {
      if (depth === 0) return k;
      depth--;
    }
  }
  return -1;
}

/** Whether the `{` at `open` is a ternary branch (`… ? {` or `… : {`, not `key: {`).
 * @param {string} code @param {number} open */
function isBranch(code, open) {
  const before = code.slice(Math.max(0, open - 200), open).trimEnd();
  return /\?$/.test(before) || (/:$/.test(before) && !/[\w$]\s*:$/.test(before));
}

/** The object a key at `at` belongs to: a ternary branch and the parens of a spread `...(` are
 * looked through (the skill's core-count form). -1 at the top of the file; null when the shape
 * cannot be followed (inside an array or a call). @param {string} code @param {number} at
 * @returns {number | null} */
function ownerOf(code, at) {
  let o = enclosingOpen(code, at);
  while (o >= 0) {
    const c = code[o];
    if (c === "{" && !isBranch(code, o)) return o;
    if (c === "[") return null;
    if (c === "(" && !/\.\.\.\s*$/.test(code.slice(Math.max(0, o - 10), o))) return null;
    o = enclosingOpen(code, o);
  }
  return -1;
}

/** Whether a call's parens (not a spread's `...(`) sit between `from` and the bracket at
 * `stop`. @param {string} code @param {number} from @param {number} stop */
function throughCall(code, from, stop) {
  for (let o = enclosingOpen(code, from); o > stop; o = enclosingOpen(code, o))
    if (code[o] === "(" && !/\.\.\.\s*$/.test(code.slice(Math.max(0, o - 10), o))) return true;
  return false;
}

/** Whether the object at `open` is named `name` (`name: {`). @param {string} code
 * @param {number} open @param {RegExp} name */
const namedAs = (code, open, name) =>
  new RegExp(String.raw`\b(?:${name.source})\s*:\s*$`).test(code.slice(Math.max(0, open - 40), open)); // prettier-ignore

/** Whether a key belongs where the runner reads it: directly in the `test` block, or (a pool
 * key) in `poolOptions.<pool>` of it. Null when the shape cannot be followed.
 * @param {string} code @param {Hit} hit @param {number} testOpen @returns {boolean | null} */
function vitestOwnLevel(code, hit, testOpen) {
  const own = ownerOf(code, hit.index);
  if (own === null) return null;
  // An object handed to a call inside `test` (`...pick({ maxWorkers: 2 })`): its shape is code.
  if (own > testOpen && throughCall(code, own, testOpen)) return null;
  if (!POOL_KEYS.includes(hit.key)) return own === testOpen;
  if (own < 0 || !namedAs(code, own, /(?:vm)?(?:forks|threads|Forks|Threads)/)) return false;
  const options = ownerOf(code, own);
  if (options === null) return null;
  return options >= 0 && namedAs(code, options, /poolOptions/) && ownerOf(code, options) === testOpen; // prettier-ignore
}

/** The `{` of the object a Jest config exports: `module.exports = {`, `export default {`, the
 * same inside `defineConfig(`, or a JSON text's own object. An export that is a name or another
 * call cannot be followed in the file: its reason instead.
 * @param {string} code @returns {{ open: number } | { why: string }} */
function exportedObject(code) {
  if (/^\s*\{/.test(code)) return { open: code.indexOf("{") };
  const m = /(?:\bmodule\.exports\s*=|\bexport\s+default)\s*(?:defineConfig\s*\(\s*)?/.exec(code);
  if (!m) return { why: "the file exports no config object" };
  const at = (m.index ?? 0) + m[0].length;
  if (code[at] === "{") return { open: at };
  const what = (/^[^\n;]*/.exec(code.slice(at))?.[0] ?? "").trim().slice(0, 40);
  return { why: `the exported config is ${what}, which cannot be followed in the file` };
}

/** Whether a Jest key is a key of the exported object itself.
 * @param {string} code @param {Hit} hit @param {number} open @returns {boolean | null} */
function jestOwnLevel(code, hit, open) {
  const own = ownerOf(code, hit.index);
  return own === null ? null : own === open;
}

/** The hits at the runner's own level, or "unknown" when a worker key's place cannot be
 * followed. @param {Hit[]} hits @param {(h: Hit) => boolean | null} own
 * @returns {Hit[] | Limit} */
function ownHits(hits, own) {
  /** @type {Hit[]} */
  const out = [];
  for (const h of hits) {
    const level = own(h);
    if (level === null && h.key !== "pool")
      return { kind: "unknown", why: `the place of ${h.key} cannot be followed (it sits in an array or a call)` }; // prettier-ignore
    if (level) out.push(h);
  }
  return out;
}

/** One key's value as a limit. fileParallelism false and singleFork/singleThread true mean one
 * worker. @param {string} code @param {Map<number, Literal>} strings @param {Hit} hit
 * @returns {Limit} */
function limitOf(code, strings, hit) {
  if (underCondition(code, hit.index))
    return { kind: "unknown", why: `${hit.key} is set only under a condition` };
  const { text, start } = valueAt(code, hit.valueFrom);
  const flag = ONE_WORKER[hit.key];
  if (flag !== undefined)
    return text === flag ? { kind: "value", n: 1, text: `${hit.key}: ${flag}` } : { kind: "none" };
  if (/^\d+$/.test(text)) return { kind: "value", n: Number(text), text };
  const lit = strings.get(start);
  if (lit && lit.end - start === text.length)
    return { kind: "value", n: /^\d+$/.test(lit.text) ? Number(lit.text) : NaN, text: `"${lit.text}"` }; // prettier-ignore
  const core = CORE_VALUE.exec(text);
  if (core) return { kind: "value", n: Number(core[1]), text: "the core-count form" };
  if (text === "undefined") return { kind: "none" };
  return { kind: "unknown", why: `${hit.key} is computed (${text.replace(/\s+/g, " ").slice(0, 40)})` }; // prettier-ignore
}

const KEYS = /\b(maxWorkers|maxForks|maxThreads|fileParallelism|singleFork|singleThread|pool|projects|workspace)\s*:\s*/g; // prettier-ignore

/** Every option key in code[from, to), in order. @param {string} code @param {number} from
 * @param {number} to @returns {Hit[]} */
function keysIn(code, from, to) {
  return [...code.slice(from, to).matchAll(KEYS)].map((m) => ({
    key: m[1] ?? "",
    index: from + (m.index ?? 0),
    valueFrom: from + (m.index ?? 0) + m[0].length,
  }));
}

/** Whether options in code[from, to) may come from another file: mergeConfig, extends, preset,
 * or a spread of a name into an object (a spread into an array, `exclude: [...x]`, sets no
 * option). `skip`: a span left out (the projects list, read by its own rule).
 * @param {string} code @param {number} [from] @param {number} [to] @param {Span | null} [skip] */
function borrows(code, from = 0, to = code.length, skip = null) {
  const seen = skip ? code.slice(0, skip.start) + " ".repeat(skip.end - skip.start) + code.slice(skip.end) : code; // prettier-ignore
  const part = seen.slice(from, to);
  if (/\bmergeConfig\s*\(|\b(?:extends|preset)\s*:/.test(part)) return true;
  for (const m of part.matchAll(/\.\.\.\s*[\w$.]+(?![\w$.]*\s*\()/g))
    if (code[enclosingOpen(code, from + (m.index ?? 0))] === "{") return true;
  return false;
}

/** The last limit among `hits` with one of `keys`, or null. @param {string} code
 * @param {Map<number, Literal>} strings @param {Hit[]} hits @param {string[]} keys
 * @returns {Limit | null} */
function lastOf(code, strings, hits, keys) {
  /** @type {Limit | null} */
  let last = null;
  for (const h of hits) if (keys.includes(h.key)) last = limitOf(code, strings, h);
  return last?.kind === "none" ? null : last;
}

/** The pool a Vitest config runs: its `pool` key, else the version's default.
 * @param {string} code @param {Map<number, Literal>} strings @param {Hit[]} hits @param {number} major */
export function poolOf(code, strings, hits, major) {
  const h = [...hits].reverse().find((x) => x.key === "pool");
  const lit = h ? strings.get(valueAt(code, h.valueFrom).start) : undefined;
  return lit?.text ?? (major < 2 ? "threads" : "forks");
}

/** @typedef {{ start: number, end: number, text: string }} Span */

/** The value of the own-level `projects` (or `workspace`) key, or null.
 * @param {string} code @param {Hit[]} hits @param {(h: Hit) => boolean | null} isOwn
 * @returns {Span | null} */
function projectsSpan(code, hits, isOwn) {
  const h = hits.find((x) => (x.key === "projects" || x.key === "workspace") && isOwn(x) === true);
  if (!h) return null;
  const { text, start } = valueAt(code, h.valueFrom);
  return { start, end: start + text.length, text };
}

/** The hits outside `span`. @param {Hit[]} hits @param {Span | null} span */
const outside = (hits, span) =>
  span ? hits.filter((h) => h.index < span.start || h.index >= span.end) : hits;

/** The entries of the array at `open`: their code text and where it starts.
 * @param {string} code @param {number} open @returns {{ text: string, start: number }[]} */
function entriesOf(code, open) {
  const end = closeOf(code, open) - 1;
  /** @type {{ text: string, start: number }[]} */
  const out = [];
  let depth = 0;
  let from = open + 1;
  for (let k = open + 1; k <= end; k++) {
    const c = code[k] ?? "";
    if (k === end || (c === "," && depth === 0)) {
      const raw = code.slice(from, k);
      out.push({ text: raw.trim(), start: from + raw.length - raw.trimStart().length });
      from = k + 1;
    } else if ("{([".includes(c)) depth++;
    else if ("})]".includes(c)) depth--;
  }
  return out.filter((e) => e.text);
}

const OWN_LIMIT =
  /\b(?:maxWorkers|maxForks|maxThreads|fileParallelism|singleFork|singleThread)\s*:/;

/** The limit a plain inline entry sets in its own `test` block, or null when it sets none.
 * @param {string} code @param {Map<number, Literal>} strings @param {number} start
 * @param {number} end @param {{ major: number | null, pool: string }} ctx @returns {Limit | null} */
function entryLimit(code, strings, start, end, ctx) {
  const open = code.indexOf("{", start);
  for (const m of code.slice(open, end).matchAll(/\btest\s*:\s*\{/g)) {
    if (ownerOf(code, open + (m.index ?? 0)) !== open) continue;
    const at = open + (m.index ?? 0) + m[0].length - 1;
    const hits = keysIn(code, at + 1, closeOf(code, at) - 1).filter((h) => vitestOwnLevel(code, h, at) === true); // prettier-ignore
    const pool = hits.some((h) => h.key === "pool") ? poolOf(code, strings, hits, ctx.major ?? 4) : ctx.pool; // prettier-ignore
    return limitInTest(code, strings, hits, ctx.major, pool);
  }
  return null;
}

/** The limit that decides among entries that each set their own: an unknown one, then one
 * that is no whole number of 1 or more, then the highest. @param {Limit[]} set @returns {Limit} */
function worstOf(set) {
  const unknown = set.find((l) => l.kind !== "value");
  if (unknown) return unknown;
  const values = /** @type {{ kind: "value", n: number, text: string }[]} */ (set);
  return values.find((l) => !(Number.isInteger(l.n) && l.n >= 1)) ?? values.reduce((a, b) => (b.n > a.n ? b : a)); // prettier-ignore
}

/** Why one entry of a `projects` list cannot be read, or "" when it can. `inherits`: the top
 * limit holds for it, so an own limit next to it cannot be read either.
 * @param {string} code @param {Map<number, Literal>} strings
 * @param {{ text: string, start: number }} entry @param {boolean} inherits @returns {string} */
function entryProblem(code, strings, { text: t, start }, inherits) {
  if (/^["'`]/.test(t)) return "an entry is a config file";
  if (t.startsWith("...")) return "an entry is spread from code";
  const notPlain = entryWhy(code, strings, start, start + t.length);
  if (notPlain) return notPlain;
  const ext = ownExtends(code, start, start + t.length);
  if (ext !== null && ext !== "true" && ext !== "false") return "an entry extends another config";
  if (OWN_LIMIT.test(t) && inherits) return "an entry sets its own limit";
  return "";
}

/** The value text of the entry's own `extends` key (a key of the entry object itself, not of
 * data nested in it), or null. @param {string} code @param {number} start @param {number} end
 * @returns {string | null} */
function ownExtends(code, start, end) {
  const open = code.indexOf("{", start);
  if (open < 0 || open >= end) return null;
  for (const m of code.slice(open, end).matchAll(/\bextends\s*:\s*/g)) {
    const at = open + (m.index ?? 0);
    if (ownerOf(code, at) === open) return valueAt(code, at + m[0].length).text;
  }
  return null;
}

/** What the entries of a Vitest `projects` list decide, or null when they leave it to the top.
 * The top limit holds for an inline entry without its own (up to 4; in 5 unless `extends` is
 * false or a path): a path, a spread, an entry from code or `extends` cannot be read; an own
 * limit next to a top limit cannot either. With no top limit, an entry without its own runs
 * uncapped (null), and when every entry sets its own, the worst of them decides. An entry with
 * `extends: false` inherits nothing: the top limit does not hold for it, it is judged by its own
 * limit (none: the run is uncapped), and the worst of it and the top limit decides. Inside an
 * entry only a plain literal is read: anything else could set a limit the text does not show.
 * @param {string} code @param {Map<number, Literal>} strings @param {Span} span
 * @param {{ top: Limit | null, major: number | null, pool: string }} ctx @returns {Limit | null} */
function projectsLimit(code, strings, span, ctx) {
  const why = (/** @type {string} */ what) => /** @type {Limit} */ ({ kind: "unknown", why: `several projects inside: ${what}` }); // prettier-ignore
  if (!span.text.startsWith("[")) return why("the list comes from code");
  /** @type {Limit[]} */
  const set = [];
  let uncapped = false;
  let alone = false;
  for (const { text: t, start } of entriesOf(code, span.start)) {
    const free = ownExtends(code, start, start + t.length) === "false";
    const problem = entryProblem(code, strings, { text: t, start }, Boolean(ctx.top) && !free);
    if (problem) return why(problem);
    alone ||= free;
    const own = OWN_LIMIT.test(t) ? entryLimit(code, strings, start, start + t.length, ctx) : null; // prettier-ignore
    if (own) set.push(own);
    else if (free || !ctx.top) uncapped = true;
    else set.push(ctx.top);
  }
  if (ctx.top && !alone) return null;
  if (uncapped) return ctx.top ? { kind: "none" } : null;
  return set.length ? worstOf(set) : null;
}

const FROM_ELSEWHERE = { kind: "unknown", why: "the options may come from another file" };
const SEVERAL = { kind: "unknown", why: "several projects inside" };
const POOL_KEYS = ["maxForks", "maxThreads", "singleFork", "singleThread"];

/** The worker limit a Vitest config sets, and its pool. `major` is the installed Vitest's
 * major version, or null when it could not be read. @param {string} src @param {number | null} major
 * @returns {Limit & { pool?: string }} */
export function vitestConfigLimit(src, major) {
  const { code, strings } = codeOf(src);
  if (/\bdefineWorkspace\s*\(/.test(code)) return /** @type {Limit} */ (SEVERAL);
  const t = /\btest\s*:\s*/.exec(code);
  if (!t) return /** @type {Limit} */ (borrows(code) ? FROM_ELSEWHERE : { kind: "none" });
  const at = t.index + t[0].length;
  if (code[at] !== "{") return { kind: "unknown", why: "the test options come from code" };
  const end = closeOf(code, at);
  const all = keysIn(code, at + 1, end - 1);
  const isOwn = (/** @type {Hit} */ h) => vitestOwnLevel(code, h, at);
  const span = projectsSpan(code, all, isOwn);
  const own = ownHits(outside(all, span), isOwn);
  if (!Array.isArray(own)) return own;
  const hits = own.filter((h) => h.key !== "projects" && h.key !== "workspace");
  const pool = poolOf(code, strings, hits, major ?? 4);
  const found = limitInTest(code, strings, hits, major, pool);
  const entries = span ? projectsLimit(code, strings, span, { top: found, major, pool }) : null; // prettier-ignore
  if (entries) return entries.kind === "unknown" ? entries : { ...entries, pool };
  if (found) return found.kind === "unknown" ? found : { ...found, pool };
  if (borrows(code, at, end, span) || /\bmergeConfig\s*\(/.test(code))
    return /** @type {Limit} */ (FROM_ELSEWHERE);
  return { kind: "none", pool };
}

/** The limit the keys of a `test` block set: one worker, then (up to Vitest 3) the pool's own
 * option, then maxWorkers. Null when none is set. @param {string} code
 * @param {Map<number, Literal>} strings @param {Hit[]} hits @param {number | null} major
 * @param {string} pool @returns {Limit | null} */
function limitInTest(code, strings, hits, major, pool) {
  const one = lastOf(code, strings, hits, ["fileParallelism"]);
  if (one?.kind === "value") return one;
  const poolHits = hits.filter((h) => POOL_KEYS.includes(h.key));
  if (poolHits.length && major === null)
    return { kind: "unknown", why: "the Vitest version could not be read, and pool options count only up to Vitest 3" }; // prettier-ignore
  if (poolHits.length && major !== null && major <= 3) {
    const keys = /threads/i.test(pool) ? ["maxThreads", "singleThread"] : ["maxForks", "singleFork"]; // prettier-ignore
    const fromPool = lastOf(code, strings, poolHits, keys);
    if (fromPool) return fromPool;
  }
  return lastOf(code, strings, hits, ["maxWorkers"]);
}

/** The worker limit a Jest config sets (a JS config's text, or a JSON object's text).
 * @param {string} src @returns {Limit} */
export function jestConfigLimit(src) {
  const { code, strings } = codeOf(src);
  const exported = exportedObject(code);
  if ("why" in exported) return { kind: "unknown", why: exported.why };
  const all = keysIn(code, 0, code.length);
  const isOwn = (/** @type {Hit} */ h) => jestOwnLevel(code, h, exported.open);
  const own = ownHits(outside(all, projectsSpan(code, all, isOwn)), isOwn);
  if (!Array.isArray(own)) return own;
  // maxWorkers is a top-level option of Jest: a `projects` entry cannot set it (jest 30.5.2).
  const hits = own;
  const max = lastOf(code, strings, hits, ["maxWorkers"]);
  if (max) return max;
  return /** @type {Limit} */ (borrows(code) ? FROM_ELSEWHERE : { kind: "none" });
}
