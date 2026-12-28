// temp-leftovers.rules.js — the pure decisions of temp-leftovers.js (#289, slices 10 and 11).
// Every function takes its facts as arguments: no file, no clock, no process is read here.
import path from "node:path";
import { findTempLeaks, isScanned } from "./check-temp-cleanup.js";
import { maskSource } from "./check-plugin-paths.js";
import { traceNames } from "./temp-leftovers.trace.js";

/** @typedef {import("./temp-leftovers.trace.js").Trace} Trace */

/** A folder changed this recently is never deleted. */
export const HOLD_MS = 48 * 60 * 60 * 1000;
/** A traced /private/tmp folder was made at most this far from its log line. */
export const BIRTH_WINDOW_MS = 2 * 60 * 1000;

/** What one top-level entry of a temp folder is, read from disk before the decision.
 * @typedef {{ path: string, name: string, isSymlink: boolean, isDir: boolean, uid: number,
 *   birthtimeMs: number, newestChangeMs: number, hasGit: boolean, bytes: number,
 *   complete: boolean, id: Identity }} Facts
 * `newestChangeMs` is the newest of mtime, ctime and birth time of the folder and everything
 * inside; `complete` is false when part of it could not be read.
 * @typedef {{ dev: number, ino: number, birthtimeMs: number, mtimeMs: number, ctimeMs: number }} Identity
 * The folder itself at planning time: the delete checks it again right before it runs.
 * @typedef {{ kind: "test" | "private", now: number, uid: number, keep: string[],
 *   prefixes: Set<string>, traces: Trace[], open: string[] | null }} Context
 * `open` is every path lsof shows open, or null when lsof failed.
 * @typedef {{ verdict: "delete" | "kept" | "untraced", why: string }} Decision */

const CALL = /(?<![\w$.])testTempDir\s*\(\s*(?=["'])/g;
const NAME = /^[\w.@+-]+$/;

/** The folder-name prefixes one test file passes to testTempDir (one string argument: the system
 * temp folder) or to a direct mkdtemp in the system temp folder. Code only: comments and the
 * inside of strings are masked, as the leak check reads them. @param {string} file @param {string} text */
export function prefixesIn(file, text) {
  const { masked, literals } = maskSource(text);
  const plain = literals.filter((l) => text[l.start] === '"' || text[l.start] === "'");
  const byStart = new Map(plain.map((l) => [l.start, l]));
  /** @type {string[]} */
  const out = [];
  // The masking does not know regex literals: a `/` before the call on its line (a regex, or a
  // division) may mean the call is regex text, so that line gives no prefix.
  const clear = (/** @type {number} */ at) =>
    !masked.slice(masked.lastIndexOf("\n", at - 1) + 1, at).includes("/");
  for (const m of masked.matchAll(CALL)) {
    const lit = byStart.get((m.index ?? 0) + m[0].length);
    if (lit && clear(m.index ?? 0) && /^\s*\)/.test(masked.slice(lit.end))) out.push(lit.text);
  }
  for (const hit of findTempLeaks(file, text)) {
    const [from, to] = hit.arg;
    const call = masked.lastIndexOf("mkdtemp", from);
    const last = plain.filter((l) => l.start >= from && l.end <= to).pop()?.text ?? "";
    if (call >= 0 && clear(call)) out.push(last.endsWith("/") ? "" : path.posix.basename(last));
  }
  return out.filter((p) => NAME.test(p));
}

/** A prefix grants ownership only when it is specific: 6 characters or more, ending in `-`, `.`
 * or `_`. A short prefix such as "r" would match ordinary folders. @param {string} p */
export const isSpecificPrefix = (p) => p.length >= 6 && /[-._]$/.test(p);

/** Every specific prefix of the test files the leak check reads.
 * @param {string[]} files repo-relative @param {(rel: string) => string | null} read */
export function testPrefixes(files, read) {
  const all = files.filter(isScanned).flatMap((f) => prefixesIn(f, read(f) ?? ""));
  return new Set(all.filter(isSpecificPrefix));
}

/** Is `name` one of the prefixes plus mkdtemp's 6 letters or digits?
 * @param {string} name @param {Set<string>} prefixes */
export function matchesPrefix(name, prefixes) {
  const tail = name.slice(-6);
  return name.length > 6 && /^[A-Za-z0-9]{6}$/.test(tail) && prefixes.has(name.slice(0, -6));
}

/** Does a --keep value hold this name? A trailing `*` is a prefix match.
 * @param {string} name @param {string[]} keep */
export function keepMatches(name, keep) {
  return keep.some((k) => (k.endsWith("*") ? name.startsWith(k.slice(0, -1)) : name === k));
}

/** The paths of `lsof -Fn` output (its `n` lines). @param {string} out */
export function parseOpenPaths(out) {
  return out.split("\n").flatMap((l) => (l.startsWith("n/") ? [l.slice(1)] : []));
}

/** @type {WeakMap<string[], Set<string>>} */
const openIndexes = new WeakMap();

/** Every open path and every folder above it, built once per lsof list: a scan of the whole list
 * per folder was quadratic on a temp folder of 600k entries. @param {string[]} open */
function openIndex(open) {
  let idx = openIndexes.get(open);
  if (idx) return idx;
  idx = new Set();
  for (const p of open) {
    idx.add(p);
    for (let i = p.indexOf("/", 1); i > 0; i = p.indexOf("/", i + 1)) idx.add(p.slice(0, i));
  }
  openIndexes.set(open, idx);
  return idx;
}

/** Is any open path the folder or inside it? @param {string} dir @param {string[]} open */
export function inUse(dir, open) {
  return openIndex(open).has(dir);
}

/** Why a /private/tmp folder is not proven made by a Xenomoon session, or null when it is.
 * @param {Facts} f @param {Trace[]} traces */
export function missingProof(f, traces) {
  const named = traces.filter((t) => traceNames(t, f.name));
  if (!named.length) return "no session log made it";
  const ok = named.filter((t) => t.ok);
  if (!ok.length) return "the logged call that made it failed";
  if (!ok.some((t) => Math.abs(f.birthtimeMs - t.ts) <= BIRTH_WINDOW_MS))
    return "made at another time than the logged call";
  if (f.hasGit) return "a .git inside";
  return null;
}

/** The never-rules on the name alone, or null. @param {string} name @param {string[]} keep */
function nameRule(name, keep) {
  if (name.startsWith(".")) return "hidden";
  if (name.startsWith("claude-")) return "a claude- folder";
  if (keepMatches(name, keep)) return "--keep";
  return null;
}

/** The decision for one entry. @param {Facts} f @param {Context} ctx @returns {Decision} */
export function decide(f, ctx) {
  const kept = (/** @type {string} */ why) => /** @type {Decision} */ ({ verdict: "kept", why });
  const named = nameRule(f.name, ctx.keep);
  if (named) return kept(named);
  if (f.isSymlink) return kept("a symlink");
  if (!f.isDir) return { verdict: "untraced", why: "not a folder" };
  if (f.uid !== ctx.uid) return kept("not yours");
  const proof =
    ctx.kind === "test"
      ? matchesPrefix(f.name, ctx.prefixes)
        ? null
        : "no test uses its prefix"
      : missingProof(f, ctx.traces);
  if (proof) return { verdict: "untraced", why: proof };
  if (!f.complete) return kept("part of it could not be read");
  if (ctx.open === null) return kept("lsof failed, use unknown");
  if (inUse(f.path, ctx.open)) return kept("in use");
  if (ctx.now - f.newestChangeMs < HOLD_MS) return kept("changed in the last 48 h");
  return { verdict: "delete", why: ctx.kind === "test" ? "a test folder" : "made by a session" };
}

/** A byte count for people. @param {number} n */
export function size(n) {
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i ? v.toFixed(1) : v} ${units[i]}`;
}
